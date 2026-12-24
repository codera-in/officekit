import { readFile } from 'node:fs/promises';
import { expect, test } from '@playwright/test';
import { CATALOGUE, buttonCount, openApp, rec, serveCatalogue } from './catalogue-real.mjs';

// The shipped app never falls back to the prototype it is built on (ui/data/wiring.js, ui/wire/fence.js and owned.js;
// tests/app-wiring.test.mjs holds the same on a stand-in page). Here in a real browser: a normal start leaves the
// window alone and every tool wired; a wiring step that throws closes the window with a plain popup; and a tool nobody
// wired says so instead of showing the prototype's page.
const TOOLS = JSON.parse(await readFile(new URL('../ui/tools.json', import.meta.url), 'utf8'));
const PROTOTYPE_ONLY = ['color_reader', 'window_layouts'];
const openByName = (page, id) => page.evaluate(tool => {
  const b = Object.assign(document.createElement('button'), { hidden: true });
  b.dataset.tool = tool; document.querySelector('#win').append(b); b.click(); b.remove();
}, id);

test('a normal start leaves the window open and has every catalogue tool wired', async ({ page }) => {
  await serveCatalogue(page);
  const problems = await openApp(page);
  expect(await page.evaluate(() => [window.OfficeKitWiring.ok(), window.OfficeKitWiring.closed(), window.OfficeKitWiring.failed().length])).toEqual([true, false, 0]);
  await expect(page.locator('#ok-closed')).toHaveCount(0);
  expect(await page.evaluate(() => document.querySelector('#win').inert)).toBe(false);
  const ids = TOOLS.map(t => t.id).filter(id => !PROTOTYPE_ONLY.includes(id));
  expect(ids.length).toBeGreaterThanOrEqual(150);
  expect(await page.evaluate(all => all.filter(id => !window.OfficeKitWiring.tool(id)), ids)).toEqual([]);
  expect(await page.evaluate(all => all.filter(id => !window.OfficeKitWiring.tool(id)), PROTOTYPE_ONLY)).toEqual(PROTOTYPE_ONLY);
  expect(problems).toEqual([]);
});

test('a wiring step that throws closes the window: one plain popup, no button, nothing behind it answers', async ({ page }) => {
  await serveCatalogue(page);
  // The first step of ui/wire/privacy.js throws, as a broken build would.
  await page.route('**/assets/officekit-app.js', async route => {
    const js = await (await route.fetch()).text(), head = (await readFile(new URL('../ui/wire/privacy.js', import.meta.url), 'utf8')).slice(0, 80);
    const at = js.indexOf('try{\nif(OfficeKitData.source===\'real\'', js.indexOf(head));
    expect(js.indexOf(head)).toBeGreaterThan(0); expect(at).toBeGreaterThan(0);
    await route.fulfill({ contentType: 'text/javascript', body: `${js.slice(0, at)}try{\nthrow new Error('this step throws');\n${js.slice(at + 'try{\n'.length)}` });
  });
  const errors = [];
  page.on('pageerror', e => errors.push(e.message));
  await page.goto('/');
  const box = page.locator('#ok-closed');
  await expect(box).toBeVisible();
  await expect(box.locator('h2')).toHaveText('OfficeKit could not start properly.');
  await expect(box.locator('p').first()).toHaveText('Part of the app did not load, so it is closed rather than show you something that is not real. Nothing on this Mac was changed. Quit OfficeKit and open it again. If you see this again, install the latest version.');
  await expect(box.locator('p').nth(1)).toHaveText('Did not load: ui/wire/privacy.js');
  await expect(box.locator('button, a')).toHaveCount(0);
  // AGENTS.md button limit: the popup has none, and every button behind it is inert.
  expect(await page.evaluate(() => [...document.querySelectorAll('.btn')].filter(b => !b.closest('[inert]')).length)).toBe(0);
  expect(await page.evaluate(() => [...document.querySelector('#mac').children].filter(e => e.id !== 'ok-closed' && !e.matches('.scrim.on:not(#scrim)')).every(e => e.inert))).toBe(true);
  // The popup is inside the window and readable.
  const [b, w] = [await box.boundingBox(), page.viewportSize()];
  expect(b.x).toBeGreaterThanOrEqual(0); expect(b.x + b.width).toBeLessThanOrEqual(w.width); expect(b.y).toBeGreaterThanOrEqual(0);
  // Keys and clicks reach nothing: no search, no page change, and the popup stays.
  await page.keyboard.press('Meta+k');
  await page.keyboard.press('Escape');
  await expect(page.locator('#pal.on')).toHaveCount(0);
  await page.mouse.click(b.x - 40, b.y + 300);
  await page.locator('.tbar [data-nav="tools"]').click({ force: true, timeout: 2000 }).catch(() => {});
  await expect(page.locator('#v-tools.on')).toHaveCount(0);
  await expect(box).toBeVisible();
  // The steps after the broken one still ran, and the error still reached the page.
  expect(await page.evaluate(() => [window.OfficeKitWiring.closed(), window.OfficeKitWiring.failed().map(f => f.step), window.OfficeKitWiring.tool('storage_analyzer'), window.OfficeKitWiring.tool('pii_redaction')]))
    .toEqual([true, ['ui/wire/privacy.js'], 'page', null]);
  expect(errors).toEqual(['this step throws']);
});

test('a tool nobody wired does not show the prototype\'s page: it says it cannot run', async ({ page }) => {
  // A catalogue that lists the prototype's own Window layouts, which the app has no engine for.
  await serveCatalogue(page, { tools: [...CATALOGUE, rec('window_layouts', 'Window layouts', 'System')] });
  const problems = await openApp(page);
  await openByName(page, 'window_layouts');
  const sheet = page.locator('#sheet.on');
  await expect(sheet.locator('h2')).toHaveText('Window layouts cannot run in this version of OfficeKit.');
  await expect(sheet.locator('p.sub')).toHaveText('Nothing was made and nothing on this Mac was changed. Install the latest version of OfficeKit and try again.');
  expect(await buttonCount(page)).toBe(1);
  await expect(page.locator('#v-tool')).toBeEmpty();
  await expect(page.locator('#abar.on')).toHaveCount(0);
  await sheet.locator('button', { hasText: 'Close' }).click();
  await expect(page.locator('#sheet.on')).toHaveCount(0);
  // A wired tool still opens as before.
  await openByName(page, 'loan_emi');
  await expect(page.locator('#v-tool #tfields')).toBeVisible();
  await expect(page.locator('#sheet.on')).toHaveCount(0);
  expect(problems).toEqual([]);
});
