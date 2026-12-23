import { expect, test } from '@playwright/test';
import { openApp, serveCatalogue } from './catalogue-real.mjs';

// A Mac window, not a web page (found in the packaged app on macOS 27.3, 2026-12-23).
test('a stray drag selects nothing, and text can still be selected', async ({ page }) => {
  await serveCatalogue(page);
  const problems = await openApp(page, '/');
  await page.mouse.move(700, 620); await page.mouse.down(); await page.mouse.move(300, 200, { steps: 5 }); await page.mouse.up();
  expect(await page.evaluate(() => getSelection().toString())).toBe('');
  await page.evaluate(() => { document.querySelector('#v-start').innerHTML = '<p id="t" style="padding:40px;user-select:text;-webkit-user-select:text">A result a person wants to copy</p>'; });
  const box = await page.locator('#t').boundingBox();
  await page.mouse.move(box.x + 41, box.y + 50); await page.mouse.down(); await page.mouse.move(box.x + 160, box.y + 50, { steps: 5 }); await page.mouse.up();
  expect((await page.evaluate(() => getSelection().toString())).length).toBeGreaterThan(5);
  expect(problems || []).toEqual([]);
});

test('scroll bars that stay on screen are thin and take the colour of what is under them', async ({ page }) => {
  await serveCatalogue(page);
  await openApp(page, '/');
  await page.evaluate(() => document.documentElement.classList.add('bars'));
  const look = await page.evaluate(() => { const s = document.querySelector('#scroll'); return { bar: s.offsetWidth - s.clientWidth, side: s.scrollWidth <= s.clientWidth, hero: s.style.getPropertyValue('--hero-h') }; });
  expect(look.bar).toBeLessThanOrEqual(10);
  expect(look.side).toBe(true);
  expect(parseFloat(look.hero)).toBeGreaterThan(100);
});

test('the search puts a tool whose shown name matches first', async ({ page }) => {
  await serveCatalogue(page);
  await openApp(page, '/');
  await page.keyboard.press('Meta+k');
  await page.locator('#pin').fill('remove location');
  await expect(page.locator('#presults .res').first()).toContainText('Remove location from photos');
});
