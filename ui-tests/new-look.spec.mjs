import { expect, test } from '@playwright/test';
import { goTool } from './go-tool.mjs';
import { noHorizontalOverflow } from './catalogue-real.mjs';

// The new look (owner, 2026-12-21; design/new-look). It replaced the pixel and motion comparisons with the earlier
// prototype: these tests hold what the owner asked of this design, on the fixture's sample data.
async function open(page, { lic = 'active', theme = 'light' } = {}) {
  const problems = [];
  page.on('pageerror', e => problems.push(e.message));
  await page.goto('/fixture/?fixture=prototype');
  await page.waitForFunction(() => window.__okReview);
  await page.evaluate(([l, t]) => { window.__okReview.lic(l); window.__okReview.theme(t); }, [lic, theme]);
  return problems;
}

for (const [lic, theme] of [['active', 'dark'], ['locked', 'light']]) {
  test(`every tool opens with at most three buttons and nothing running off the side (${lic}, ${theme})`, async ({ page }) => {
    test.setTimeout(150_000);
    await page.emulateMedia({ reducedMotion: 'reduce' });
    const problems = await open(page, { lic, theme });
    const bad = await page.evaluate(async () => {
      const out = [], shown = e => e.offsetParent && e.getClientRects().length;
      for (const id of window.__okReview.tools()) {
        window.__okReview.tool(id);
        await new Promise(r => setTimeout(r, 160));
        const win = document.querySelector('#win'), scroll = document.querySelector('#scroll');
        const buttons = [...document.querySelectorAll('#scroll .view.on .btn, #abar .btn')].filter(shown).length;
        if (id !== 'global_launcher' && win.dataset.view !== 'tool') out.push(`${id}: did not open`); // the launcher opens its Settings page
        if (buttons > 3 && !win.classList.contains('editing')) out.push(`${id}: ${buttons} buttons`);
        if (scroll.scrollWidth > scroll.clientWidth + 1) out.push(`${id}: runs off the side`);
      }
      return out;
    });
    expect(bad).toEqual([]);
    expect(problems).toEqual([]);
  });
}

test('every tool has a drawing or an icon, and a photo is drawn in color', async ({ page }) => {
  await open(page);
  await page.locator('.tbar [data-nav="tools"]').click();
  for (const group of await page.locator('#nav [data-cat]').all()) {
    await group.click();
    const empty = await page.locator('#wall .nl-tc .art').evaluateAll(arts => arts.filter(a => !a.querySelector('svg')?.childElementCount).length);
    expect(empty).toBe(0);
  }
  await page.locator('#nav [data-cat="Images"]').click();
  expect(await page.locator('#wall [data-tool="image_batch"] .art .p5').first().evaluate(e => getComputedStyle(e).fill)).toBe('rgb(91, 83, 228)');
});

test('a drop area shows what goes in it', async ({ page }) => {
  await open(page);
  for (const id of ['pdf_merge', 'image_batch', 'pii_redaction']) {
    await goTool(page, id);
    await expect(page.locator('#v-tool .drop .fan .pg').first()).toBeVisible();
  }
});

test('the top tabs share one pill that slides to the tab pressed', async ({ page }) => {
  await open(page);
  const pill = () => page.locator('.tabs').evaluate(e => getComputedStyle(e, '::before').transform);
  const from = await pill();
  await page.locator('.tbar [data-nav="activity"]').click();
  await page.waitForTimeout(120);
  const middle = await pill();
  await page.waitForTimeout(600);
  const to = await pill();
  expect(new Set([from, middle, to]).size).toBe(3);
});

test('a chart says its values under the hand, and an answer copies with the word beside it, not in a tooltip', async ({ page }) => {
  await open(page);
  await goTool(page, 'loan_emi');
  // The page slides in, so the hand goes to where the chart is now.
  await expect(async () => {
    const bars = await page.locator('#tresult .nl-bars').boundingBox();
    await page.mouse.move(bars.x + bars.width / 2, bars.y + bars.height / 2, { steps: 3 });
    await expect(page.locator('#nl-tip')).toContainText('Month', { timeout: 300 });
  }).toPass({ timeout: 5000 });
  await expect(page.locator('#nl-tip')).toContainText('Interest');
  await page.mouse.move(5, 5);
  const answer = page.locator('#tresult .hero b.nl-copy');
  await answer.click();
  await expect(answer).toHaveClass(/done/);
  expect(await answer.evaluate(e => getComputedStyle(e, '::after').content)).toContain('Copied');
  await expect(page.locator('#nl-tip.on')).toHaveCount(0);
});

test('removing a file slides it out and closes the gap', async ({ page }) => {
  await open(page);
  await goTool(page, 'pdf_merge');
  await page.locator('#v-tool [data-tact="choose"]').first().click();
  const rows = page.locator('#tinput .frow:not(.fghost)');
  await expect(rows).toHaveCount(3);
  await rows.first().hover();
  await rows.first().locator('.x').click();
  await expect(rows).toHaveCount(2);
  await expect(page.locator('.fghost')).toHaveCount(0); // the leaving row goes once it has slid out
  expect(await noHorizontalOverflow(page)).toBe(true);
});

test('Home without a key opens on turning a call into notes; no name says EMI', async ({ page }) => {
  await open(page, { lic: 'locked' });
  await expect(page.locator('#v-start [data-hm-pick][aria-selected="true"] b')).toHaveText('Turn a call into notes');
  await expect(page.locator('#v-start .deal .btn')).toHaveCount(2);
  await page.evaluate(() => window.__okReview.lic('active'));
  await expect(page.locator('#v-start')).toContainText('Loan payments');
  await expect(page.locator('#v-start')).not.toContainText('EMI');
});

test('a very wide window is used: Settings in columns, Tools across, and the filter away from the top search', async ({ page }) => {
  const problems = await open(page);
  const edges = sel => page.locator(sel).evaluateAll(all => [...new Set(all.filter(e => e.offsetHeight).map(e => Math.round(e.getBoundingClientRect().left)))].length);
  for (const [width, columns] of [[1240, 1], [1920, 2], [3440, 3]]) {
    await page.setViewportSize({ width, height: 1000 });
    await page.evaluate(() => window.__okReview.nav('settings'));
    await expect.poll(() => edges('.settings > div > .scard'), { message: `${width}` }).toBe(columns);
    const over = await page.locator('.settings > div > .scard').evaluateAll(all => { const r = all.filter(e => e.offsetHeight).map(e => e.getBoundingClientRect()); return r.some((a, i) => r.some((b, j) => i < j && a.left < b.right - 1 && b.left < a.right - 1 && a.top < b.bottom - 1 && b.top < a.bottom - 1)); });
    expect(over, 'no card over another').toBe(false);
    await page.evaluate(() => window.__okReview.nav('tools'));
    const [filter, search] = await page.evaluate(() => ['.ok-filter', '.nl-find, #top [data-ok-pal], .nl-search'].map(s => { const e = [...document.querySelectorAll(s)].find(x => x.offsetHeight); return e ? e.getBoundingClientRect().toJSON() : null; }));
    expect(filter).not.toBeNull(); if (search) expect(filter.right).toBeLessThanOrEqual(search.left + 1);
    await noHorizontalOverflow(page);
  }
  expect(await edges('#wall .nl-job')).toBeGreaterThan(1);
  expect(problems).toEqual([]);
});

test('a wide window puts the file and its pages beside the choices; a narrow one puts them back in one column', async ({ page }) => {
  await page.setViewportSize({ width: 1700, height: 1000 });
  const problems = await open(page);
  await goTool(page, 'pdf_compress');
  await page.locator('#v-tool [data-tact="choose"]').first().click();
  await expect(page.locator('#dk figure')).toHaveCount(8);
  await expect(page.locator('#dk')).toContainText('The first 8 of 22 pages');
  const at = s => page.locator(s).evaluate(e => { const r = e.getBoundingClientRect(); return { x: r.left, r: r.right, y: r.top }; });
  expect((await at('#tfields')).x).toBeGreaterThan((await at('#tinput')).r);
  expect((await at('#pcx')).x).toBeGreaterThan((await at('#dk')).r);
  await expect(page.locator('#pcx .wyg b')).toHaveAttribute('title', 'Site-survey-photos_compressed.pdf');
  await page.locator('#f-level, #tfields select').first().focus();
  await page.setViewportSize({ width: 1000, height: 800 });
  await expect(page.locator('#dk')).toHaveCount(0);
  await expect(page.locator('#tfields select').first()).toBeFocused(); // moving the parts keeps the place
  expect(await page.locator('#v-tool .tool').evaluate(t => [...t.querySelectorAll('#tinput,#tfields,#pcx,#tresult')].map(e => e.id))).toEqual(['tinput', 'tfields', 'pcx', 'tresult']);
  expect(await noHorizontalOverflow(page)).toBe(true);
  expect(problems).toEqual([]);
});

test('time zone suggestions are a list: one row each, no place twice, none under the bar', async ({ page }) => {
  await open(page);
  await goTool(page, 'time_zone_converter');
  await page.locator('[data-tzedit="add"]').click();
  await page.locator('#tzq').fill('india');
  const rows = page.locator('#tzhits [role="option"]');
  const names = await rows.locator('b').allTextContents();
  expect(names.length).toBeGreaterThan(3);
  expect(new Set(names).size).toBe(names.length);
  await expect.poll(() => page.evaluate(() => { const b = [...document.querySelectorAll('#tzhits [role="option"]')].map(x => x.getBoundingClientRect());
    return b.every((r, i) => !i || r.top >= b[i - 1].bottom) && b.at(-1).bottom <= document.querySelector('#abar').getBoundingClientRect().top; })).toBe(true);
});

test('Glass is chosen by pressing its picture; memory use lines up whether or not an app can be quit', async ({ page }) => {
  await open(page);
  await page.locator('.tbar [data-nav="settings"]').click();
  const boxes = page.locator('.ps-glass button');
  await expect(boxes).toHaveCount(3);
  await boxes.nth(2).click();
  await expect(page.locator('.ps-glass [aria-pressed="true"]')).toContainText('Solid');
  await expect(page.locator('#v-settings')).not.toContainText('What you work with most');
  await page.locator('.tbar [data-nav="start"], .tbar [data-nav="home"]').first().click();
  await page.locator('[data-fact="apps"]').click();
  const right = await page.locator('#factpop .prow .v').evaluateAll(e => e.map(x => Math.round(x.getBoundingClientRect().right)));
  expect(right.length).toBeGreaterThan(1);
  expect(new Set(right).size).toBe(1);
});
