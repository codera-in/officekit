import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import { goTool } from './go-tool.mjs';
import { expect, test } from '@playwright/test';
import { buttonCount, openApp, rec, serveCatalogue } from './catalogue-real.mjs';
import { stubNativeLicense } from './license-state.mjs';

// No tool asks for a typed code or format when a control can ask for the thing itself, and answers read as people say them.
// The controls send the same request bodies as before. The real API answers.
const C = 'Calculators', D = 'Developer & network';
const TOOLS = [rec('work_hours', 'Work hours', C), rec('business_days', 'Business days', C), rec('fractions_ratios', 'Fractions', C), rec('math_eval', 'Scientific', C), rec('units_convert', 'Units', 'Unit Converters'), rec('loan_emi', 'Loan payment', C), rec('margin_markup', 'Margin', C),
  rec('geometry', 'Geometry', C), rec('age_calculator', 'Age', C), rec('quadratic_solver', 'Quadratic', C), rec('developer_utilities', 'Base64 and hashes', D), rec('text_metrics', 'Count words', D), rec('timestamp_converter', 'Timestamp', D)];
async function start(page) {
  await stubNativeLicense(page, 'active');
  await page.addInitScript(() => {
    const invoke = window.__TAURI__.core.invoke; window.__copied = [];
    window.__TAURI__.core.invoke = (c, a) => c === 'officekit_api_token' ? Promise.resolve('0123456789abcdef0123456789abcdef') : c === 'officekit_api_origin' ? Promise.resolve('http://127.0.0.1:8000')
      : c === 'result_copy_text' ? (window.__copied.push(a.text), Promise.resolve(null)) : invoke(c, a);
  });
  await serveCatalogue(page, { tools: TOOLS });
  const posts = []; page.on('request', r => { if (r.method() === 'POST' && r.url().includes('/api/calculator/')) posts.push(r.postDataJSON()); });
  await openApp(page); return posts;
}
const answer = page => page.locator('#tresult'), hero = page => page.locator('#tresult .kv .hero b');

test('Work hours: shifts are dates and times, added and removed, and the total is in hours', async ({ page }) => {
  const posts = await start(page); await goTool(page, 'work_hours');
  await expect(hero(page)).toHaveText('16 h');
  await expect(answer(page)).toContainText('Week of'); await expect(answer(page)).not.toContainText(/W10|minutes/);
  await page.locator('[data-pladd="shift"]').click();
  await expect(page.locator('.pl-shift')).toHaveCount(3);
  const last = page.locator('.pl-shift').nth(2);
  await expect(last.locator('[data-plk="date"]')).toHaveValue('2026-03-04');
  await last.locator('[data-plk="start"]').fill('09:00'); await last.locator('[data-plk="end"]').fill('12:15'); await last.locator('[data-plk="rest"]').fill('0');
  await expect(hero(page)).toHaveText('19 h 15 min');
  await page.locator('#f-zone').selectOption('Europe/London');
  await expect.poll(() => posts.at(-1).time_zone).toBe('Europe/London');
  expect(posts.at(-1).rows[2]).toMatchObject({ date: '2026-03-04', start: '09:00', end: '12:15', break_minutes: 0 });
  await page.locator('[data-plx="0"]').click();
  await expect(page.locator('.pl-shift')).toHaveCount(2);
  await expect(hero(page)).toHaveText('11 h 15 min');
  await page.locator('.pl-shift').first().locator('[data-plk="start"]').fill('');
  await expect(answer(page)).toContainText('needs a start and an end time');
  expect(await buttonCount(page)).toBeLessThanOrEqual(3);
});

test('Business days: a holiday is picked from a calendar and can be removed', async ({ page }) => {
  const posts = await start(page); await goTool(page, 'business_days');
  await expect(hero(page)).toHaveText('22'); await expect(answer(page)).not.toContainText(/holiday/i);
  await page.locator('#pl-day').fill('2026-03-17'); await page.locator('[data-pladd="day"]').click();
  await expect(hero(page)).toHaveText('21');
  expect(posts.at(-1).holidays).toEqual(['2026-03-17']);
  await page.locator('.pl-dates [data-plx="0"]').click();
  await expect(hero(page)).toHaveText('22');
});

test('Fractions, scientific and units: two boxes with a line, keys that write functions, and things to try', async ({ page }) => {
  const posts = await start(page); await goTool(page, 'fractions_ratios');
  await expect(hero(page)).toHaveText('5/6');
  await page.locator('#f-ld').fill('3'); await expect(hero(page)).toHaveText('2/3');
  await page.locator('#f-op').selectOption('Simplify'); await expect(page.locator('#f-rn')).toHaveCount(0);
  await goTool(page, 'math_eval');
  await page.locator('.pl-keys button', { hasText: '√' }).click(); await page.keyboard.type('256)');
  await expect(page.locator('#f-expr')).toHaveValue('√(256)'); await expect(hero(page)).toHaveText('16');
  await page.locator('[data-plset="√2 × 20"]').click(); await expect(hero(page)).toHaveText('28.284');
  await page.locator('[data-plset="sin(30)"]').click(); await expect(hero(page)).toHaveText('0.5'); // degrees
  await page.locator('[data-plset="2^10"]').click(); await expect(hero(page)).toHaveText('1,024');
  await hero(page).click(); await expect.poll(() => page.evaluate(() => window.__copied.at(-1))).toBe('1024');
  await goTool(page, 'units_convert'); await page.locator('[data-unset="72°F"]').click();
  await expect(answer(page)).toContainText('22.22'); expect(posts.length).toBeGreaterThan(1);
});

test('Answers read as people say them', async ({ page }) => {
  await start(page); await goTool(page, 'geometry');
  await expect(hero(page)).toHaveText(/^[\d.,]+ m²$/); await expect(answer(page)).toContainText('π × r²'); await expect(answer(page)).not.toContainText(/\^2|pi \*/);
  await goTool(page, 'quadratic_solver'); await expect(answer(page)).toContainText('x is'); await expect(answer(page)).not.toContainText('residual');
  await goTool(page, 'age_calculator'); await expect(hero(page)).toContainText('years'); await expect(answer(page)).not.toContainText(/\d{4}-\d\d-\d\d/);
});

test('Text tools and developer tools have their own tabs', async ({ page }) => {
  await start(page); await goTool(page, 'text_metrics');
  await expect(page.getByLabel('Text tools').locator('[data-dvtab]')).toHaveText(['Text', 'Lines', 'Find', 'Markdown']);
  await goTool(page, 'developer_utilities');
  await expect(page.getByLabel('Developer tools').locator('[aria-selected="true"]')).toHaveText('Base64');
  await expect(page.getByLabel('Developer tools').locator('[data-dvtab]')).toHaveText(['JSON & YAML', 'Base64', 'URL', 'JWT', 'Hash', 'Timestamp', 'UUID']);
});

// The Timestamp tool shows "Your time" for the Mac's own zone (the API's local_zone, else the window's), so what "india"
// adds depends on where the Mac is. Both are fixed here: the answer is the same on a Mac in London, Kolkata or UTC.
const zoneRows = page => page.locator('#dvt-out .dv-rows tr');
async function timestampIn(page, zone) {
  await start(page);
  await page.route('**/api/developer/time-zones', async route => {
    const r = await route.fetch({ url: `http://127.0.0.1:${process.env.OFFICEKIT_UI_TEST_API_PORT || '19873'}/api/developer/time-zones`, headers: { ...route.request().headers(), authorization: `Bearer ${process.env.OFFICEKIT_UI_TEST_TOKEN}` } });
    await route.fulfill({ response: r, json: { ...await r.json(), local_zone: zone } });
  });
  const zones = page.waitForResponse('**/api/developer/time-zones');
  await goTool(page, 'timestamp_converter'); await zones;
  await expect(zoneRows(page).first()).toContainText('Your time');
  await page.locator('[data-dvt="add"]').click();
  await page.locator('#dvt-zone').fill('india'); await page.keyboard.press('Enter');
}
test.describe('on a Mac in London', () => {
  test.use({ timezoneId: 'Europe/London' });
  // Linux container gap, not yet diagnosed; the macOS CI job runs this test.
  test('a time zone is found by country and gets a row of its own', { tag: '@linux-gap' }, async ({ page }) => {
    await timestampIn(page, 'Europe/London');
    await expect(zoneRows(page).nth(1)).toContainText('Kolkata'); await expect(zoneRows(page).nth(1).locator('[data-dvt-rm="Asia/Kolkata"]')).toBeVisible();
    await expect(zoneRows(page)).toHaveCount(7);
  });
});
test.describe('on a Mac in India', () => {
  test.use({ timezoneId: 'Asia/Kolkata' });
  // Linux container gap, not yet diagnosed; the macOS CI job runs this test.
  test('asking for the Mac’s own zone adds no second row and says it is already shown', { tag: '@linux-gap' }, async ({ page }) => {
    await timestampIn(page, 'Asia/Kolkata');
    await expect(page.locator('#status')).toHaveText('That time zone is already shown.');
    await expect(page.locator('#dvt-zone')).toHaveCount(0); await expect(page.locator('[data-dvt="add"]')).toBeVisible();
    await expect(zoneRows(page)).toHaveCount(6); await expect(page.locator('#dvt-out [data-dvt-rm]')).toHaveCount(0);
    // A zone that has a row already is answered the same way.
    await page.locator('[data-dvt="add"]').click(); await page.locator('#dvt-zone').fill('tokyo'); await page.keyboard.press('Enter');
    await expect(zoneRows(page)).toHaveCount(7); await expect(page.locator('#status')).not.toHaveText('That time zone is already shown.');
    await page.locator('[data-dvt="add"]').click(); await page.locator('#dvt-zone').fill('japan'); await page.keyboard.press('Enter');
    await expect(page.locator('#status')).toHaveText('That time zone is already shown.'); await expect(zoneRows(page)).toHaveCount(7);
  });
});

test('Units are picked from lists: kind, amount, from, to and swap; typing still works', async ({ page }) => {
  await start(page); await goTool(page, 'units_convert');
  await page.locator('#un-cat').selectOption('volume'); await page.locator('#un-amt').fill('2');
  await page.locator('#un-from').selectOption('cup_us'); await page.locator('#un-to').selectOption('milliliter');
  await expect(hero(page)).toHaveText('473.176 milliliters');
  await page.locator('[data-unswap]').click();
  await expect(page.locator('#un-from')).toHaveValue('milliliter'); await expect(page.locator('#un-to')).toHaveValue('cup_us');
  await page.locator('#un-amt').fill('12 lbs');
  await expect(page.locator('#un-cat')).toHaveValue('mass'); await expect(hero(page)).toHaveText('5.443 kilograms');
  expect(await buttonCount(page)).toBeLessThanOrEqual(3);
});

test('Every unit in the lists converts with the real service', async ({ page }) => {
  await start(page);
  const src = readFileSync(new URL('../ui/look/choose.js', import.meta.url), 'utf8');
  const lists = vm.runInNewContext(`${src.slice(src.indexOf('const UNITS='), src.indexOf('const UNIT_TO='))};UNITS`);
  const bad = await page.evaluate(async lists => {
    const all = Object.entries(lists).flatMap(([cat, [, units]]) => units.map(u => [cat, u[0], u[2]])), wrong = [];
    await Promise.all(all.map(async ([cat, id, token]) => {
      const r = await fetch('http://127.0.0.1:8000/api/units/conversions', { method: 'POST', headers: { 'content-type': 'application/json', authorization: 'Bearer 0123456789abcdef0123456789abcdef' }, body: JSON.stringify({ query: `5 ${token}` }) });
      const b = await r.json(); if (b.category !== cat || b.unit !== id) wrong.push([token, b]);
    }));
    return all.length ? wrong : ['no units'];
  }, JSON.parse(JSON.stringify(lists))).catch(e => [String(e)]);
  expect(bad).toEqual([]);
});

test('The currency is picked once and every money calculator uses it', async ({ page }) => {
  await start(page); await goTool(page, 'loan_emi');
  await page.locator('[data-cur]').first().selectOption('INR');
  await expect(answer(page)).toContainText('₹');
  await expect(answer(page)).not.toContainText('$');
  await goTool(page, 'margin_markup');
  await expect(page.locator('#tfields .ch-cur').first()).toContainText('₹'); await expect(answer(page)).toContainText('₹');
});

test('Timestamp: a calendar and a clock, or a pasted number, give the same moment in words', async ({ page }) => {
  await start(page); await goTool(page, 'timestamp_converter');
  await page.locator('#dvt-in').fill('1800000000');
  await expect(page.locator('#dvt-out')).toContainText('January 15, 2027');
  await expect(page.locator('#dvt-when')).toHaveValue(/^2027-01-1[45]T/);
  await page.locator('#dvt-when').fill('2027-03-05T09:30:00');
  await expect(page.locator('#dvt-out')).toContainText('Friday, March 5, 2027 at 9:30:00 AM');
});

test('Large amounts are grouped, and either way of writing them is read the same', async ({ page }) => {
  await start(page); await goTool(page, 'margin_markup');
  const cost = page.locator('#tfields [data-money]').first(), reads = [];
  for (const typed of ['1234567.5', '1,234,567.50', '1.234.567,50', '$1,234,567.5']) {
    await cost.fill(typed); await cost.blur(); reads.push((await cost.inputValue()).replace(/0$/, ''));
  }
  expect(reads).toEqual(Array(4).fill('1,234,567.5'));
  await cost.fill('12,5'); await cost.blur(); await expect(cost).toHaveValue('12.5');
});
