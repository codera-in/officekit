import { goTool } from './go-tool.mjs';
import { expect, test } from '@playwright/test';
import { buttonCount, openApp, rec, serveCatalogue } from './catalogue-real.mjs';
import { stubNativeLicense } from './license-state.mjs';

// No tool asks for a typed code or format when a control can ask for the thing itself, and answers read as people say them.
// The controls send the same request bodies as before. The real API answers.
const C = 'Calculators', D = 'Developer & network';
const TOOLS = [rec('work_hours', 'Work hours', C), rec('business_days', 'Business days', C), rec('fractions_ratios', 'Fractions', C), rec('math_eval', 'Scientific', C), rec('units_convert', 'Units', 'Unit Converters'),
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
  await goTool(page, 'units_convert'); await page.locator('[data-plset="72°F"]').click();
  await expect(answer(page)).toContainText('22.22'); expect(posts.length).toBeGreaterThan(1);
});

test('Answers read as people say them', async ({ page }) => {
  await start(page); await goTool(page, 'geometry');
  await expect(hero(page)).toHaveText(/^[\d.,]+ m²$/); await expect(answer(page)).toContainText('π × r²'); await expect(answer(page)).not.toContainText(/\^2|pi \*/);
  await goTool(page, 'quadratic_solver'); await expect(answer(page)).toContainText('x is'); await expect(answer(page)).not.toContainText('residual');
  await goTool(page, 'age_calculator'); await expect(hero(page)).toContainText('years'); await expect(answer(page)).not.toContainText(/\d{4}-\d\d-\d\d/);
});

test('Text tools and developer tools have their own tabs, and a time zone is found by country', async ({ page }) => {
  await start(page); await goTool(page, 'text_metrics');
  await expect(page.getByLabel('Text tools').locator('[data-dvtab]')).toHaveText(['Text', 'Lines', 'Find', 'Markdown']);
  await goTool(page, 'developer_utilities');
  await expect(page.getByLabel('Developer tools').locator('[aria-selected="true"]')).toHaveText('Base64');
  await expect(page.getByLabel('Developer tools').locator('[data-dvtab]')).toHaveText(['JSON & YAML', 'Base64', 'URL', 'JWT', 'Hash', 'Timestamp', 'UUID']);
  await goTool(page, 'timestamp_converter'); await page.locator('[data-dvt="add"]').click();
  await page.locator('#dvt-zone').fill('india'); await page.keyboard.press('Enter');
  await expect(page.locator('#dvt-out')).toContainText(/Kolkata|Calcutta/);
});
