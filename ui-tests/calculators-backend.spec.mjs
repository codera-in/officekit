import { goTool } from './go-tool.mjs';
import { expect, test } from '@playwright/test';
import { buttonCount, openApp, rec, serveCatalogue } from './catalogue-real.mjs';

// Calculators against the real local API (plan 2026-12-20-redesign-phase-d1-calculators, Task D1-4): the page shows the
// numbers the Python API returns for the same inputs, formatted as 1.0.190 did.
const API = `http://127.0.0.1:${process.env.OFFICEKIT_UI_TEST_API_PORT || '19873'}`;
const TOOLS = [rec('loan_emi', 'Loan EMI', 'Calculators'), rec('everyday_percentages', 'Percentages', 'Calculators'),
  rec('date_difference', 'Date difference', 'Calculators'), rec('units_convert', 'Unit converter', 'Unit Converters')];
const ask = async (request, path, data) => {
  const r = await request.post(`${API}${path}`, { data, headers: { authorization: `Bearer ${process.env.OFFICEKIT_UI_TEST_TOKEN}` } });
  expect(r.status()).toBe(200);
  return r.json();
};
const open = async (page, id) => {
  await serveCatalogue(page, { tools: TOOLS });
  const problems = await openApp(page);
  await goTool(page, id);
  await expect(page.locator('#v-tool')).toBeVisible();
  return problems;
};
const usd = n => n.toLocaleString('en-US', { style: 'currency', currency: 'USD' });

test('Loan EMI shows the API\'s instalment, interest and full schedule', async ({ page, request }) => {
  const d = await ask(request, '/api/calculator/loan-emi', { principal: 50000, annual_interest_rate: 7.5, tenure_years: 5 });
  const problems = await open(page, 'loan_emi');
  const out = page.locator('#tresult');
  await expect(out).toContainText(usd(d.monthly_emi));
  await expect(out).toContainText(usd(d.total_interest));
  await expect(out).toContainText(usd(d.total_payment));
  await expect(out.locator('tbody tr')).toHaveCount(d.schedule.length);
  await expect(out.locator('[data-pcsave]')).toBeVisible();
  expect(await buttonCount(page)).toBeLessThanOrEqual(3);
  expect(problems).toEqual([]);
});

test('a percentage is the API\'s answer, and a new input asks again', async ({ page, request }) => {
  const d = await ask(request, '/api/calculator/percent-of', { percent: 15, value: 240 });
  await open(page, 'everyday_percentages');
  await expect(page.locator('#tresult')).toContainText(`15% of 240${d.result}`);
  const e = await ask(request, '/api/calculator/percent-of', { percent: 12.5, value: 240 });
  await page.locator('#f-percent').fill('12.5');
  await expect(page.locator('#tresult')).toContainText(`12.5% of 240${e.result}`);
});

test('a date difference is the API\'s days, months and weeks', async ({ page, request }) => {
  const d = await ask(request, '/api/calculator/date-differences', { start_date: '2024-01-15', end_date: '2026-10-22', inclusive: false });
  await open(page, 'date_difference');
  const out = page.locator('#tresult');
  await expect(out).toContainText(`Days between${d.days.toLocaleString('en-US')}`);
  await expect(out).toContainText(`${d.years} years, ${d.months} months, ${d.rem_days} days`);
  await expect(out).toContainText(`${d.weeks} weeks, ${d.week_days} days`);
});

test('a unit conversion shows the API\'s units, and an unknown unit shows its message', async ({ page, request }) => {
  const d = await ask(request, '/api/units/conversions', { query: '5 km' });
  const problems = await open(page, 'units_convert');
  const rows = page.locator('#tresult .ug button');
  await expect(rows).toHaveCount(d.results.length - 1); // the chosen one is the answer above the list
  const meter = d.results.find(r => r.unit === 'meter');
  await expect(page.locator('#tresult')).toContainText(new RegExp(`${Number(meter.value.toPrecision(10)).toLocaleString('en-US')}\\s*meters`));
  await page.locator('#un-amt').fill('5 xyz');
  await expect(page.locator('#tresult .errline')).toContainText('"xyz" isn\'t a unit this converter knows.');
  expect(await buttonCount(page)).toBeLessThanOrEqual(3);
  expect(problems).toEqual([]);
});
