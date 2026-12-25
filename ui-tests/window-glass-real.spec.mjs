import { expect, test } from '@playwright/test';
import { buttonCount } from './catalogue-real.mjs';
import { goTool } from './go-tool.mjs';
import { calls, openSettings, pane, startSettings } from './settings-stub.mjs';

// Glass behind the main window (DESIGN_SYSTEM.md "Main window glass"; the old page's spec was
// legacy/ui-tests/main-window-glass.spec.mjs). The real bundle on a stubbed shell that answers `window_glass_place`:
// with Clear or Tinted the window and its bars are see-through in computed style and every ink still reads on the
// worst wallpaper; with Solid, a refusal or no answer the page is exactly the page without glass. The blur itself is
// native and is not seen here.
const NATIVE = {
  app_settings_status: 'fn:(a,w)=>w.__app',
  app_settings_save: 'fn:(a,w)=>{ w.__app = { ...w.__app, ...a.update }; if (w.__follow) w.__glass = w.__app.glass; return w.__app; }',
  window_glass_place: 'fn:(a,w)=>{ if (w.__glass === "throw") throw "Glass is unavailable"; return w.__glass; }',
  finder_open_in_status: true, crash_restart_status: false,
};
// `answer` is what the shell says it drew; `saved` is the Glass setting.
async function start(page, { answer = 'clear', saved = answer, scheme = 'light', follow = false } = {}) {
  await page.emulateMedia({ colorScheme: scheme });
  await page.addInitScript(([answer, saved, follow]) => { if (window.__glass === undefined) Object.assign(window, { __glass: answer, __follow: follow, __app: { setupDone: true, setupCompletedAt: '2026-11-03', glass: saved, modelId: 'parakeet_v3' } }); }, [answer, saved, follow]);
  const problems = await startSettings(page, { native: NATIVE });
  await expect(page.locator('html')).toHaveAttribute('data-theme', scheme);
  return problems;
}
const level = page => page.locator('html');

// A colour as the browser paints it: drawn on a canvas over `under`, read back as [r, g, b] and the alpha it had.
const painted = (page, selector, prop, under) => page.evaluate(([selector, prop, under]) => {
  const el = selector === 'html' ? document.documentElement : document.querySelector(selector);
  const color = prop.startsWith('--') ? (() => { const probe = document.createElement('i'); probe.style.color = `var(${prop})`; el.append(probe); const c = getComputedStyle(probe).color; probe.remove(); return c; })() : getComputedStyle(el)[prop];
  const read = back => { const c = Object.assign(document.createElement('canvas'), { width: 1, height: 1 }).getContext('2d', { colorSpace: 'srgb' }); c.fillStyle = back; c.fillRect(0, 0, 1, 1); c.fillStyle = color; c.fillRect(0, 0, 1, 1); return [...c.getImageData(0, 0, 1, 1).data].slice(0, 3); };
  const onBlack = read('#000'), onWhite = read('#fff');
  return { rgb: read(under || '#fff'), alpha: Math.round((1 - (onWhite[0] - onBlack[0]) / 255) * 100) / 100, text: color };
}, [selector, prop, under]);
const lum = rgb => { const [r, g, b] = rgb.map(c => { const v = c / 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; }); return 0.2126 * r + 0.7152 * g + 0.0722 * b; };
const contrast = (a, b) => { const [x, y] = [lum(a) + 0.05, lum(b) + 0.05]; return Math.max(x, y) / Math.min(x, y); };
// The worst the material can be behind each theme (src-tauri/macos-glass-logic.swift; tests/app-window-glass.test.mjs reads them there).
const BACKDROP = { light: '#B3BCCA', dark: '#4F5563' };
const CLEAR = ['body', '#mac', '#win', '.tbar', '.path', '.scroll'];
// Every element's fill, ink and edge, as computed: what "the same page" means below.
const look = page => page.evaluate(() => [document.documentElement, ...document.querySelectorAll('body, body *')].map(e => { const s = getComputedStyle(e); return `${e.tagName}${e.id ? `#${e.id}` : ''}.${e.className && e.className.baseVal === undefined ? e.className : ''}|${s.backgroundColor}|${s.backgroundImage}|${s.color}|${s.boxShadow}|${s.borderTopColor}|${s.opacity}`; }));

for (const scheme of ['light', 'dark']) {
  for (const [answer, windowAlpha, paneAlpha] of [['clear', 0.4, 0.62], ['tinted', scheme === 'dark' ? 0.82 : 0.8, 0.8]]) {
    test(`${answer} glass, ${scheme}: the window and its bars are see-through, cards and fields are not, and every ink reads`, async ({ page }) => {
      const problems = await start(page, { answer, scheme });
      await expect(level(page)).toHaveAttribute('data-window-glass', answer);
      expect(await calls(page, 'window_glass_place')).toEqual([{ theme: scheme }]);
      await openSettings(page, 'general');
      // The tint is the page's own colour, part see-through, on the root; everything between it and the page is clear.
      const tint = await painted(page, 'html', 'backgroundColor');
      expect(tint.alpha).toBeCloseTo(windowAlpha, 1);
      const solidPage = await painted(page, 'html', '--bg');
      expect(solidPage.alpha).toBe(1);
      expect((await painted(page, 'html', 'backgroundColor', '#000')).rgb).toEqual(solidPage.rgb.map(v => Math.round(v * tint.alpha)));
      for (const sel of CLEAR) expect((await painted(page, sel, 'backgroundColor')).alpha, sel).toBe(0);
      // Settings cards are panes over it.
      expect((await painted(page, '.v-settings .scard', 'backgroundColor')).alpha).toBeCloseTo(paneAlpha, 1);
      // Every ink keeps 4.5:1 on the window glass and on a pane over it, on the worst wallpaper.
      const windowOn = (await painted(page, 'html', 'backgroundColor', BACKDROP[scheme])).rgb;
      const paneOn = await page.evaluate(([under, back]) => { const c = Object.assign(document.createElement('canvas'), { width: 1, height: 1 }).getContext('2d'); for (const fill of [back, getComputedStyle(document.documentElement).backgroundColor, getComputedStyle(document.querySelector('.v-settings .scard')).backgroundColor]) { c.fillStyle = fill; c.fillRect(0, 0, 1, 1); } return [...c.getImageData(0, 0, 1, 1).data].slice(0, 3); }, [null, BACKDROP[scheme]]);
      for (const ink of ['--ink', '--ink-2', '--ink-3', '--accent-ink', '--ok', '--warn', '--bad']) {
        const { rgb } = await painted(page, 'html', ink);
        expect(contrast(rgb, windowOn), `${ink} on the window glass`).toBeGreaterThanOrEqual(4.5);
        expect(contrast(rgb, paneOn), `${ink} on a pane`).toBeGreaterThanOrEqual(4.5);
      }
      // The text a person reads here is drawn in those inks: the row labels and their help.
      for (const sel of ['.v-settings .scard h2', '.v-settings .srow .t b', '.v-settings .srow .t span']) expect(contrast((await painted(page, sel, 'color')).rgb, paneOn), sel).toBeGreaterThanOrEqual(4.5);
      await expect(pane(page).locator('[data-sk="gen.glass"][aria-pressed="true"] b')).toHaveText(answer === 'clear' ? 'Clear' : 'Tinted');
      await expect(pane(page).locator('.ps-glrow .ps-warn')).toHaveCount(0);
      expect(await buttonCount(page)).toBeLessThanOrEqual(3);
      // A tool page: its gray stage and the "where you are" row give way too, and its cards stay solid.
      await goTool(page, 'loan_emi');
      for (const sel of ['.tbar', '.path', '.scroll']) await expect.poll(async () => (await painted(page, sel, 'backgroundColor')).alpha, { message: `${sel} on a tool page` }).toBe(0);
      // Home keeps its own bar and its opening.
      await page.locator('.tbar [data-nav="start"], .tbar [data-nav="home"]').first().click();
      await expect(page.locator('#win')).toHaveAttribute('data-view', 'start');
      await expect.poll(async () => (await painted(page, '.tbar', 'backgroundColor')).alpha).toBe(1);
      // …and what a person types in stays solid.
      for (const sel of ['.nl-hub', '.nl-ask button']) expect((await painted(page, sel, 'backgroundColor')).alpha, sel).toBe(1);
      expect(problems).toEqual([]);
    });
  }

  test(`no glass, ${scheme}: Solid, a refusal and no answer are the page exactly as it is without glass`, async ({ page }) => {
    await start(page, { answer: 'solid', saved: 'solid', scheme });
    await expect(level(page)).toHaveAttribute('data-window-glass', 'solid');
    await openSettings(page, 'general');
    // Once the page has come to rest (the chosen option glides into place), with nothing left in motion.
    await page.addStyleTag({ content: '*,*::before,*::after{transition:none!important;animation:none!important}' });
    let before = await look(page);
    await expect.poll(async () => { const now = await look(page), same = JSON.stringify(now) === JSON.stringify(before); before = now; return same; }, { intervals: [300] }).toBe(true);
    const solid = await look(page);
    await page.evaluate(() => document.documentElement.removeAttribute('data-window-glass'));
    const plain = await look(page);
    expect(solid).toEqual(plain);
    expect((await painted(page, 'html', 'backgroundColor')).alpha).toBe(1);
    await page.evaluate(() => { document.documentElement.dataset.windowGlass = 'none'; });
    expect(await look(page)).toEqual(plain);
    // The comparison sees glass: with Clear the same page is not the same.
    await page.evaluate(() => { document.documentElement.dataset.windowGlass = 'clear'; });
    expect(await look(page)).not.toEqual(plain);
  });
}

test('the Glass row changes the window at once, in the theme the page is in, and follows a theme change', async ({ page }) => {
  const problems = await start(page, { answer: 'solid', saved: 'solid', follow: true });
  await openSettings(page, 'general');
  const p = pane(page);
  await expect(level(page)).toHaveAttribute('data-window-glass', 'solid');
  await p.locator('[data-sk="gen.glass"][data-sv="clear"]').click();
  await expect(level(page)).toHaveAttribute('data-window-glass', 'clear');
  await expect(p.locator('[data-sk="gen.glass"][aria-pressed="true"] b')).toHaveText('Clear');
  expect((await calls(page, 'app_settings_save')).at(-1)).toEqual({ update: { glass: 'clear' } });
  expect(await calls(page, 'window_glass_place')).toEqual([{ theme: 'light' }, { theme: 'light' }]);
  expect((await painted(page, 'html', 'backgroundColor')).alpha).toBeCloseTo(0.4, 1);
  await p.locator('[data-sk="gen.glass"][data-sv="tinted"]').click();
  await expect(level(page)).toHaveAttribute('data-window-glass', 'tinted');
  expect((await painted(page, 'html', 'backgroundColor')).alpha).toBeCloseTo(0.8, 1);
  // Dark is chosen in the app: the shell is asked again with it, so the material matches the page.
  await p.locator('[data-ht="dark"]').click();
  await expect(level(page)).toHaveAttribute('data-theme', 'dark');
  await expect.poll(async () => (await calls(page, 'window_glass_place')).at(-1)).toEqual({ theme: 'dark' });
  expect((await painted(page, 'html', 'backgroundColor')).alpha).toBeCloseTo(0.82, 1);
  // The shell asks the window to place its glass again after a change made elsewhere (native_glass.rs apply_level).
  await page.evaluate(() => { window.__glass = 'clear'; return window.officekitNativeGlass.refresh(); });
  await expect(level(page)).toHaveAttribute('data-window-glass', 'clear');
  await p.locator('[data-sk="gen.glass"][data-sv="solid"]').click();
  await expect(level(page)).toHaveAttribute('data-window-glass', 'solid');
  expect((await painted(page, 'html', 'backgroundColor')).alpha).toBe(1);
  expect(await buttonCount(page)).toBeLessThanOrEqual(3);
  expect(problems).toEqual([]);
});

test('a shell that refuses, or macOS reducing transparency, leaves the window solid and the row says so', async ({ page }) => {
  const problems = await start(page, { answer: 'throw', saved: 'clear' });
  await expect(level(page)).toHaveAttribute('data-window-glass', 'none');
  await openSettings(page, 'general');
  const p = pane(page), row = p.locator('.ps-glrow');
  expect((await painted(page, 'html', 'backgroundColor')).alpha).toBe(1);
  for (const sel of ['#win', '.path']) expect((await painted(page, sel, 'backgroundColor')).alpha, sel).toBe(1);
  // The saved choice is still the pressed one; what the window is doing is said beside it.
  await expect(row.locator('[aria-pressed="true"] b')).toHaveText('Clear');
  await expect(row.locator('.ps-warn')).toHaveText('This window could not be made see-through, so it stays solid.');
  // Reduce Transparency: the shell answers Solid whatever is saved. The window asks again when it comes to the front.
  await page.evaluate(() => { window.__glass = 'solid'; window.dispatchEvent(new Event('focus')); });
  await expect(level(page)).toHaveAttribute('data-window-glass', 'solid');
  await expect(row.locator('.ps-warn')).toHaveText('macOS is set to reduce transparency, so this window is solid now.');
  expect((await painted(page, 'html', 'backgroundColor')).alpha).toBe(1);
  // Glass comes back: the note goes.
  await page.evaluate(() => { window.__glass = 'clear'; window.dispatchEvent(new Event('focus')); });
  await expect(level(page)).toHaveAttribute('data-window-glass', 'clear');
  await expect(row.locator('.ps-warn')).toHaveCount(0);
  await expect(row.locator('[aria-pressed="true"] b')).toHaveText('Clear');
  expect(await buttonCount(page)).toBeLessThanOrEqual(3);
  expect(problems).toEqual([]);
});
