import { expect, test } from '@playwright/test';
import { buttonCount, openApp, serveCatalogue } from './catalogue-real.mjs';

// With Settings › General › Home background on Weather, the Home title bar takes the banner's colour and ink, so the
// top of the window is one colour (owner, 2026-12-29, option A: Home only). Other pages keep the plain bar, and Home
// without a reading keeps its indigo bar. These read the colours the page really computes, not the CSS text.
async function start(page, reading, weather = 'on') {
  await page.addInitScript(([wx, setting]) => {
    try { localStorage.setItem('officekit.home.weather', setting); } catch (_) {}
    const invoke = async cmd => {
      if (cmd === 'license_state') return 'active';
      if (cmd === 'license_status') return { device_slots_used: 1, device_slots_allowed: 3 };
      if (cmd === 'file_intake_pending') return [];
      if (cmd === 'home_weather') return wx;
      return null;
    };
    window.__TAURI__ = { core: { invoke }, event: { listen: async () => () => {} } };
  }, [reading, weather]);
  await serveCatalogue(page);
  return openApp(page);
}

// The colour a variable resolves to inside the window, read from a throwaway element.
const resolved = (page, css) => page.evaluate(value => {
  const probe = document.createElement('i');
  probe.style.background = value;
  document.querySelector('#win').appendChild(probe);
  const out = getComputedStyle(probe).backgroundColor;
  probe.remove();
  return out;
}, css);
const barColour = page => page.locator('.tbar').evaluate(el => getComputedStyle(el).backgroundColor);

test('with a reading, the Home bar is the banner colour with its ink, and the selected tab keeps its own', async ({ page }) => {
  const problems = await start(page, { state: 'ready', celsius: 31, sky: 'sun.max.fill' });
  const hub = page.locator('#v-start .nl-hub.wx');
  await expect(hub).toBeVisible();
  const banner = await hub.evaluate(el => getComputedStyle(el).backgroundColor);
  await expect.poll(() => barColour(page)).toBe(banner);
  await expect(page.locator('.tbar .search')).toHaveCSS('color', 'rgb(23, 23, 27)');
  await expect(page.locator('.tbar .ni[aria-current=page]')).toHaveCSS('color', 'rgb(43, 36, 163)');
  expect(await buttonCount(page)).toBeLessThanOrEqual(3);

  await page.locator('.tbar [data-nav="files"]').click();
  const plain = await resolved(page, 'var(--bg)');
  await expect.poll(() => barColour(page)).toBe(plain);
  expect(problems).toEqual([]);
});

for (const [name, reading, weather] of [['without a reading', { state: 'waiting' }, 'on'], ['with Home background Off, even with a reading', { state: 'ready', celsius: 31, sky: 'sun.max.fill' }, 'off']]) test(`${name}, Home keeps its indigo bar`, async ({ page }) => {
  const problems = await start(page, reading, weather);
  await expect(page.locator('#v-start .nl-hub')).toBeVisible();
  await expect(page.locator('#v-start .nl-hub.wx')).toHaveCount(0);
  await expect(page.locator('#win')).not.toHaveClass(/\bwx-on\b/);
  const indigo = await resolved(page, 'var(--ind)');
  await expect.poll(() => barColour(page)).toBe(indigo);
  expect(problems).toEqual([]);
});
