import { expect, test } from '@playwright/test';

// Owner, 2026-12-22: Copy has to copy and say so, sliders have to slide, what you type has to find something, the action
// stands by the work, and a group's tools fill the page. On the sample data, the way the review page is used.
async function open(page, size) {
  if (size) await page.setViewportSize(size);
  await page.goto('/fixture/?fixture=prototype');
  await page.waitForFunction(() => window.__okReview);
  await page.evaluate(() => { window.__okReview.lic('active'); window.__copied = []; document.addEventListener('copy', () => { const a = document.activeElement; window.__copied.push(a && a.value !== undefined ? a.value : String(getSelection())); }, true); });
}
const tool = (page, id) => page.evaluate(x => window.__okReview.tool(x), id);
const lastCopy = page => page.evaluate(() => window.__copied.at(-1));

for (const width of [1280, 2560]) {
  test(`the action has one place, over the right edge of the work, and never scrolls away at ${width}`, async ({ page }) => {
    await open(page, { width, height: 800 });
    const top = new Set();
    for (const id of ['password_generator', 'timestamp_converter', 'pdf_protect', 'dup_finder', 'loan_emi']) {
      await tool(page, id); await expect(page.locator('#abar')).toBeVisible();
      const gap = () => page.evaluate(() => { const b = [...document.querySelectorAll('#abar button')].filter(e => e.offsetWidth).at(-1), r = b.getBoundingClientRect(), t = document.querySelector('#v-tool .tool'), c = parseFloat(getComputedStyle(t).paddingRight); const cols = t.matches('.calc') ? t.lastElementChild.getBoundingClientRect().right : t.getBoundingClientRect().right - c; return { off: Math.abs(r.right - cols), top: Math.round(r.top) }; });
      await expect.poll(async () => (await gap()).off, { message: id }).toBeLessThanOrEqual(3);
      top.add((await gap()).top); await page.locator('#scroll').evaluate(e => { e.scrollTop = 9999; }); top.add((await gap()).top);
    }
    expect(top.size).toBe(1);
  });
  test(`the rows of a group are full from edge to edge at ${width}`, async ({ page }) => {
    await open(page, { width, height: 1100 }); await page.evaluate(() => window.__okReview.nav('tools'));
    for (const cat of ['Text & tables', 'Money & numbers', 'Audio & video', 'PDF']) {
      await page.locator(`#nav [data-cat="${cat}"]`).click();
      const rows = await page.evaluate(() => { const box = document.querySelector('.nl-jobs').getBoundingClientRect(); return [...document.querySelectorAll('.nl-row')].map(r => { const c = [...r.querySelectorAll('.nl-tc')].map(e => e.getBoundingClientRect()), w = c.map(b => b.width); return { left: c[0].left - box.left, right: box.right - Math.max(...c.map(b => b.right)), spread: Math.max(...w) - Math.min(...w) }; }); });
      expect(rows.length).toBeGreaterThan(0);
      for (const r of rows) { expect(Math.abs(r.left), cat).toBeLessThan(2); expect(Math.abs(r.right), cat).toBeLessThan(2); expect(r.spread, cat).toBeLessThan(2); }
      await expect(page.locator('#wall .nl-tc .nm>span').first()).not.toBeEmpty();
    }
  });
}

test('the length slider can be pressed and dragged, and Copy copies the password and says so', async ({ page }) => {
  await open(page); await tool(page, 'password_generator');
  const bar = page.locator('#v-tool input[type=range]'), box = await bar.boundingBox(), y = box.y + box.height / 2;
  await page.mouse.move(box.x + 14, y); await page.mouse.down();
  for (let i = 1; i <= 10; i++) await page.mouse.move(box.x + 14 + (box.width / 2) * i / 10, y);
  await expect(page.locator('#v-tool input[type=number]')).toHaveValue(/^1[234]\d$/); // while it is still held
  await page.mouse.up(); await expect(bar).toHaveValue(/^1[234]\d$/);
  const word = page.locator('#v-tool .pw'); await expect(word).not.toContainText('appears here');
  await page.locator('#abar button:has-text("Copy password")').click();
  await expect(page.locator('#abar .cm-on')).toContainText('Copied');
  expect(await lastCopy(page)).toBe(await word.innerText());
});

test('a color keeps its opacity slider under the hand, and a row copies its own value', async ({ page }) => {
  await open(page); await tool(page, 'color_converter');
  const box = await page.locator('#cp-alpha').boundingBox(), y = box.y + box.height / 2, at = await page.locator('#cp-alpha').evaluate(e => e.value / 100);
  await page.mouse.move(box.x + 8 + (box.width - 16) * at, y); await page.mouse.down();
  for (let i = 1; i <= 8; i++) await page.mouse.move(box.x + 8 + (box.width - 16) * (at + (0.25 - at) * i / 8), y);
  await page.mouse.up(); await expect.poll(async () => Math.abs(await page.locator('#cp-alpha').inputValue() - 25)).toBeLessThan(6);
  await page.locator('[data-cp=copyrow][data-k=RGB]').click(); expect(await lastCopy(page)).toMatch(/^rgb/);
  await expect(page.locator('[data-cp=copyrow].cm-on')).toHaveCount(1);
});

test('other units are numbers to press: one press copies it', async ({ page }) => {
  await open(page); await tool(page, 'units_convert');
  const one = page.locator('.ug button').first(), said = await one.locator('b').innerText(); await one.click();
  expect((await lastCopy(page)).replace(/,/g, '')).toContain(said.replace(/,/g, '').slice(0, 4)); await expect(one).toContainText('Copied');
});

// Linux container gap, not yet diagnosed; the macOS CI job runs this test.
test('adding a time zone: places before typing, a country finds its cities, arrows and Return pick, Esc closes', { tag: '@linux-gap' }, async ({ page }) => {
  await open(page, { width: 1280, height: 800 }); await tool(page, 'timestamp_converter');
  await expect(page.locator('#v-tool input[list]')).toHaveCount(0);
  await page.locator('[data-dvt=add]').click(); const hits = page.locator('#dvt-zone-hits [role=option]');
  await expect(hits).toHaveCount(6);
  await page.locator('#dvt-zone').pressSequentially('ind'); await expect(hits.first()).toContainText('Kolkata');
  await page.locator('#dvt-zone').fill('mumb'); await expect(hits).toHaveCount(1); await page.keyboard.press('Enter');
  await expect(page.locator('#dvt-out')).toContainText('Mumbai');
  await page.locator('[data-dvt=add]').click(); await page.locator('#dvt-zone').fill('zzzz'); await expect(page.locator('#dvt-zone-hits')).toContainText('No place called “zzzz”');
  await page.keyboard.press('Escape'); await expect(page.locator('#dvt-zone')).toHaveCount(0);
});

test('a filter’s value is offered from the column, and can be typed', async ({ page }) => {
  await open(page); await tool(page, 'data_clean_explore'); const v = page.locator('[data-fb=value]');
  if (!await v.isVisible()) await page.locator('#v-tool [data-dc=choose]').last().click();
  await v.click(); const list = page.locator('#sug button'); await expect(list.first()).toBeVisible(); const word = await list.first().innerText();
  await list.first().click(); await expect(v).toHaveValue(word); await expect(page.locator('#sug')).toBeHidden();
});

test('renaming asks for words and digits, and no code is on the page', async ({ page }) => {
  await open(page); await tool(page, 'batch_rename'); await page.locator('#v-tool [data-mfpick=files]').click();
  await page.locator('#f-before').fill('Holiday '); await page.locator('#f-digits').selectOption('01, 02, 03');
  await expect(page.locator('#v-tool table')).toContainText('Holiday 01.HEIC'); await expect(page.locator('#v-tool')).not.toContainText('{n');
});

test('on a short window every tool of the image editor is in view', async ({ page }) => {
  await open(page, { width: 1280, height: 760 }); await tool(page, 'screenshot_editor'); await page.locator('#v-tool .drop .btn').first().click();
  await expect.poll(() => page.evaluate(() => { const l = [...document.querySelectorAll('.toolrail button')].at(-1); return l && l.getBoundingClientRect().bottom <= innerHeight; })).toBe(true);
});
