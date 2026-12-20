import { expect, test } from '@playwright/test';
import { setTheme } from './theme-helper.mjs';

// Owner report 2026-12-01: in dark mode the English translation card (bg-indigo-50/50) stayed light lavender
// while its text turned light, so the text was hard to read. Every light wash with an opacity suffix must turn
// dark too, wherever it is on the page.
const WASH = /(?:^|\s)bg-(?:slate|gray|indigo|blue|sky|emerald|green|amber|yellow|rose|red)-(?:50|100)\/\d+(?:\s|$)/;

async function openApp(page) {
  await page.route('**/api/**', route => {
    const url = new URL(route.request().url());
    return route.continue({
      url: `http://127.0.0.1:${process.env.OFFICEKIT_UI_TEST_API_PORT || '19873'}${url.pathname}${url.search}`,
      headers: { ...route.request().headers(), authorization: `Bearer ${process.env.OFFICEKIT_UI_TEST_TOKEN}` },
    });
  });
  await page.goto('/');
  await setTheme(page, 'dark');
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
  // Colour helpers in the page. A canvas turns any CSS colour (rgb, oklab, …) into RGBA bytes; a background is
  // blended over the dark page colour before its luminance is taken.
  await page.evaluate(() => {
    const context = document.createElement('canvas').getContext('2d', { willReadFrequently: true });
    const rgba = color => {
      context.clearRect(0, 0, 1, 1);
      context.fillStyle = '#000';
      context.fillStyle = color;
      context.fillRect(0, 0, 1, 1);
      const [r, g, b, a] = context.getImageData(0, 0, 1, 1).data;
      return [r, g, b, a / 255];
    };
    const channel = value => { const c = value / 255; return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4; };
    const base = [19, 31, 41];
    window.__luminance = (color, overBase = false) => {
      const [r, g, b, a] = rgba(color);
      const alpha = overBase ? a : 1;
      const rgb = [r, g, b].map((v, i) => v * alpha + base[i] * (1 - alpha));
      return 0.2126 * channel(rgb[0]) + 0.7152 * channel(rgb[1]) + 0.0722 * channel(rgb[2]);
    };
  });
}

test('in dark mode every light wash with an opacity suffix is dark', async ({ page }) => {
  await openApp(page);
  const found = await page.evaluate(source => {
    const pattern = new RegExp(source);
    return [...document.querySelectorAll('.ok-app [class]')]
      .filter(node => typeof node.className === 'string' && pattern.test(node.className))
      .map(node => ({ id: node.id || node.className.slice(0, 60), luminance: Math.round(window.__luminance(getComputedStyle(node).backgroundColor, true) * 1000) / 1000 }));
  }, WASH.source);
  expect(found.length).toBeGreaterThan(5);
  expect(found.filter(wash => wash.luminance > 0.2)).toEqual([]);
});

test('the English translation card is dark with readable text in dark mode', async ({ page }) => {
  await openApp(page);
  // The translation is now the English translation tab of the result (approved 2026-12-04): an editable text box.
  const contrast = await page.locator('#dictation-translation-text').evaluate(node => {
    const background = window.__luminance(getComputedStyle(node).backgroundColor, true);
    const text = window.__luminance(getComputedStyle(node).color);
    const [hi, lo] = [text, background].sort((a, b) => b - a);
    return (hi + 0.05) / (lo + 0.05);
  });
  // WCAG AA for small text.
  expect(contrast).toBeGreaterThanOrEqual(4.5);
});
