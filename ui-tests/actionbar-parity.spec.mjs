import { expect, test } from '@playwright/test';
import { routeAuthenticatedApi } from './authenticated-app.mjs';
import { buttonCount } from './catalogue-real.mjs';
import { stubNativeLicense } from './license-state.mjs';

// The bottom action bar over every tool of the real catalogue (the old page's versions were
// legacy/ui-tests/persistent-tool-actions.spec.mjs and action-dock-placement.spec.mjs).
// AGENTS.md "File and Folder Selection": choosing files or folders belongs in the work area, never in the bar, and a bar
// button shows its whole label. AGENTS.md "Button Limit": at most three counted buttons on a page.
// Where the bar sits is ui-tests/reach.spec.mjs; three buttons per tool in each theme is ui-tests/new-look.spec.mjs.
async function start(page) {
  await stubNativeLicense(page, 'active');
  await routeAuthenticatedApi(page);
  await page.goto('/');
  await expect(page.locator('#v-start')).toBeVisible();
  await expect(page.locator('#nav [data-cat]').first()).toBeAttached();
}
const bar = page => page.evaluate(() => {
  const shown = e => e.getClientRects().length && !e.closest('[hidden]') && getComputedStyle(e).visibility !== 'hidden';
  const label = e => e.textContent.replace(/\s+/g, ' ').trim();
  const box = document.querySelector('#abar'), win = document.querySelector('#win').getBoundingClientRect();
  const buttons = box && shown(box) ? [...box.querySelectorAll('button, label.btn, a.btn')].filter(shown) : [];
  return {
    labels: buttons.map(label),
    intake: buttons.filter(b => /^(?:choose|select)\b/i.test(label(b)) || !!b.querySelector('input[type="file"]')).map(label),
    clipped: buttons.filter(b => b.scrollWidth > b.clientWidth + 1).map(label),
    outside: buttons.filter(b => { const r = b.getBoundingClientRect(); return r.left < win.left - 1 || r.right > win.right + 1 || r.bottom > win.bottom + 1; }).map(label),
  };
});

test('no tool puts Choose or Select in the bottom bar; every bar label is whole, inside the window, and within three buttons', async ({ page }) => {
  test.setTimeout(240_000);
  await start(page);
  const ids = await page.evaluate(async () => (await (await fetch('/api/tools/search?q=')).json()).tools.map(t => t.id));
  expect(ids.length).toBeGreaterThan(100);
  const intake = [], clipped = [], outside = [], many = [];
  let opened = 0, withBar = 0;
  for (const id of ids) {
    await page.evaluate(tool => { const b = Object.assign(document.createElement('button'), { hidden: true }); b.dataset.tool = tool; document.querySelector('#win').append(b); b.click(); b.remove(); }, id);
    if (!(await page.locator('#v-tool.on').count())) continue; // a Mac feature opens Settings, which has no bar
    opened += 1;
    const found = await bar(page);
    if (found.labels.length) withBar += 1;
    for (const t of found.intake) intake.push(`${id}: ${t}`);
    for (const t of found.clipped) clipped.push(`${id}: ${t}`);
    for (const t of found.outside) outside.push(`${id}: ${t}`);
    const n = await buttonCount(page);
    if (n > 3) many.push(`${id}: ${n}`);
    if (await page.locator('#sheet.on').count()) await page.keyboard.press('Escape');
  }
  expect(opened).toBeGreaterThan(100);
  expect(withBar).toBeGreaterThan(60);
  expect(intake).toEqual([]);
  expect(clipped).toEqual([]);
  expect(outside).toEqual([]);
  expect(many).toEqual([]);
});

test('the pages that are not tools show no action in the bar', async ({ page }) => {
  await start(page);
  for (const nav of ['start', 'tools', 'activity', 'files', 'settings']) {
    await page.locator(`.tbar [data-nav="${nav}"]`).click();
    await expect(page.locator(`#v-${nav}`)).toBeVisible();
    expect((await bar(page)).labels, nav).toEqual([]);
  }
});
