import { goHistory, goTool } from './go-tool.mjs';
import { readFile } from 'node:fs/promises';
import { expect, test } from '@playwright/test';
import { buttonCount, openApp, rec, serveCatalogue } from './catalogue-real.mjs';

// What 1.0.190's calculator browser tests asserted (legacy/ui-tests/calculator-flow.spec.mjs and
// compound-interest-audit.spec.mjs), against the new window and the real local API. The ledger is
// docs/parity/test-migration/browser-calculators-data-files.md.
const TOOLS = [rec('loan_emi', 'Loan EMI', 'Calculators'), rec('freelance_rate', 'Freelance rate', 'Calculators'), rec('everyday_percentages', 'Percentages', 'Calculators'),
  rec('margin_markup', 'Margin and markup', 'Calculators'), rec('vat_salestax', 'VAT', 'Calculators'), rec('compound_interest', 'Compound interest', 'Calculators')];

// The app on the real API; `posts` is every calculator and export body the page sent, in order.
async function start(page) {
  const posts = [];
  page.on('request', r => { if (r.method() === 'POST' && /\/api\/(calculator|export)\//.test(r.url())) posts.push({ path: new URL(r.url()).pathname, body: r.postDataJSON() }); });
  await serveCatalogue(page, { tools: TOOLS });
  const problems = await openApp(page);
  return { posts, problems };
}
const open = async (page, id) => {
  await goTool(page, id);
  await expect(page.locator('#v-tool')).toBeVisible();
};
const last = (posts, path) => posts.filter(p => p.path === path).pop()?.body;
const out = page => page.locator('#tresult');
const download = async (page, click) => { const d = page.waitForEvent('download'); await click(); const got = await d; return { name: got.suggestedFilename(), bytes: await readFile(await got.path()) }; };
const loan = async (page, principal, rate, years) => {
  await open(page, 'loan_emi');
  await page.locator('#f-principal').fill(principal);
  await page.locator('#f-rate').fill(rate);
  await page.locator('#f-years').fill(years);
};

test('Freelance rate: the hourly, daily and yearly figures, the assumptions in words, and Copy alone', async ({ page }) => {
  const { posts, problems } = await start(page);
  await open(page, 'freelance_rate');
  await page.locator('#f-expenses').fill('5000');
  await expect(out(page)).toContainText('$93.06 / hr');
  await expect(out(page)).toContainText('$465.28 / day');
  await expect(out(page)).toContainText('$111,666.67');
  await expect(out(page).locator('.rnote')).toContainText('$5,000.00 a year of expenses');
  await expect(out(page).locator('.rnote')).toContainText('48 working weeks');
  // One answer, no file: Copy and nothing else.
  await expect(page.locator('#b-copy')).toBeVisible();
  await expect(page.locator('[data-pcsave]')).toHaveCount(0);
  await expect(page.locator('#b-dl')).toBeHidden();
  expect(await buttonCount(page)).toBe(1);
  expect(last(posts, '/api/calculator/freelance-rate')).toEqual({ target_annual_take_home: 80000, billable_hours_per_week: 25, vacation_weeks: 4, business_expenses_annual: 5000, tax_rate_percent: 25 });
  expect(problems).toEqual([]);
});

test('Percentages: a change and a discount each ask their own route and show one answer', async ({ page }) => {
  const { posts } = await start(page);
  await open(page, 'everyday_percentages');
  await page.locator('#f-mode').selectOption('Percentage change');
  await page.locator('#f-original').fill('80');
  await page.locator('#f-newValue').fill('100');
  await expect(out(page).locator('.hero')).toHaveText(/Percentage change\s*\+25%/);
  await expect(page.locator('#b-copy')).toBeVisible();
  await page.locator('#f-mode').selectOption('Discount and sale price');
  await page.locator('#f-price').fill('100');
  await page.locator('#f-discount').fill('20');
  await expect(out(page)).toContainText('Price after discount$80.00');
  await expect(out(page)).toContainText('Savings$20.00');
  expect(last(posts, '/api/calculator/percentage-change')).toEqual({ original_value: 80, new_value: 100 });
  expect(last(posts, '/api/calculator/discount')).toEqual({ price: 100, discount_percent: 20 });
  expect(await buttonCount(page)).toBeLessThanOrEqual(3);
});

test('Margin and markup: a loss of half a cent rounds half-up and keeps its minus sign', async ({ page }) => {
  await start(page);
  await open(page, 'margin_markup');
  await page.locator('#f-cost').fill('1.25');
  await page.locator('#f-revenue').fill('1.125');
  await expect(out(page)).toContainText('-$0.13');
  await expect(out(page)).toContainText('-11.11%');
  await expect(out(page)).toContainText('-10.00%');
});

test('VAT: tax added, tax taken out, 0% and 1,000%, and an answer missing its assumptions is refused', async ({ page }) => {
  const { posts } = await start(page);
  await open(page, 'vat_salestax');
  const row = name => out(page).locator('.kv > div', { hasText: name }).locator('b');
  await page.locator('#f-amount').fill('19.99');
  await page.locator('#f-rate').fill('7.5');
  await expect(row('Tax (7.5%)')).toHaveText('$1.50');
  await expect(row('Before tax')).toHaveText('$19.99');
  await expect(row('With tax')).toHaveText('$21.49');
  await expect(out(page).locator('.rnote')).toContainText('Uses the rate you entered and rounds to the nearest cent. Check your local tax rules.');
  await expect(page.locator('[data-pcsave]')).toHaveCount(0);
  await expect(page.locator('#b-copy')).toBeVisible();

  await page.locator('[data-tog="inclusive"]').click();
  await page.locator('#f-amount').fill('21.49');
  await expect.poll(() => last(posts, '/api/calculator/vat-sales-tax')).toEqual({ amount: 21.49, tax_rate_percent: 7.5, is_inclusive: true });
  await expect(row('Before tax')).toHaveText('$19.99');
  await expect(row('With tax')).toHaveText('$21.49');

  await page.locator('[data-tog="inclusive"]').click();
  await page.locator('#f-amount').fill('19.99');
  await page.locator('#f-rate').fill('0');
  await expect(row('Tax (0%)')).toHaveText('$0.00');
  await expect(row('With tax')).toHaveText('$19.99');

  await page.locator('#f-amount').fill('1');
  await page.locator('#f-rate').fill('1000');
  await expect(row('Tax (1000%)')).toHaveText('$10.00');
  await expect(row('With tax')).toHaveText('$11.00');

  await page.route('**/api/calculator/vat-sales-tax', route => route.fulfill({ json: { net_amount: 1, tax_amount: 0.5, gross_amount: 1.5, tax_rate_percent: 50, is_inclusive: false, assumptions: {} } }));
  await page.locator('#f-rate').fill('50');
  await expect(out(page)).toContainText('OfficeKit returned an invalid tax calculation result.');
  await expect(out(page)).not.toContainText('$1.50');
  await expect(page.locator('#b-copy')).toBeHidden();
});

test('Compound interest: the chosen frequency is sent and named, and a part year gets its own last row', async ({ page }) => {
  const { posts } = await start(page);
  await open(page, 'compound_interest');
  await page.locator('#f-principal').fill('1000');
  await page.locator('#f-rate').fill('12');
  await page.locator('#f-years').fill('1.1');
  await page.locator('#f-monthly').fill('100');
  await page.locator('#f-freq').selectOption('Quarterly');
  await expect.poll(() => last(posts, '/api/calculator/compound-interest')).toEqual({ principal: 1000, annual_rate: 12, years: 1.1, monthly_contribution: 100, compound_freq: 4 });
  await expect(out(page)).toContainText('$2,521.72');
  await expect(out(page)).toContainText('$2,300.00');
  await expect(out(page)).toContainText('$221.72');
  const note = out(page).locator('.rnote');
  await expect(note).toContainText('Quarterly (4 times per year)');
  await expect(note).toContainText('deposits at the end of each month');
  await expect(note).toContainText('earns interest only');
  const rows = out(page).locator('tbody tr');
  await expect(rows).toHaveCount(2);
  await expect(rows.last()).toContainText('1.1');
  await expect(rows.last()).toContainText('$2,521.72');
  expect(await out(page).locator('table').evaluate(table => table.scrollWidth <= table.clientWidth)).toBe(true);
});

test('Compound interest: a rate of −100% is refused on this Mac, and the answer offers Copy alone', async ({ page }) => {
  const { posts } = await start(page);
  await open(page, 'compound_interest');
  await page.locator('#f-principal').fill('1000');
  await page.locator('#f-years').fill('1.1');
  await page.locator('#f-monthly').fill('100');
  await expect.poll(() => last(posts, '/api/calculator/compound-interest')?.monthly_contribution).toBe(100);
  await expect(out(page)).toContainText('You will have');
  await page.locator('#f-rate').fill('-100');
  await expect(out(page)).toContainText('Rate must be greater than −100%.');
  await expect(out(page)).not.toContainText('You will have');
  await expect(page.locator('#b-copy')).toBeHidden();
  expect(posts.some(p => p.body.annual_rate === -100)).toBe(false);
  await page.locator('#f-rate').fill('12');
  await expect.poll(() => last(posts, '/api/calculator/compound-interest')?.annual_rate).toBe(12);
  await expect(out(page)).toContainText('You will have');
  await expect(page.locator('#b-copy')).toBeVisible();
  await expect(page.locator('[data-pcsave]')).toHaveCount(0);
  await expect(page.locator('#b-dl')).toBeHidden();
  expect(await buttonCount(page)).toBe(1);
});

test('Download… gives a real file in each of the nine formats, with the attribution only when asked', async ({ page }) => {
  test.setTimeout(120_000);
  const { posts } = await start(page);
  await loan(page, '1200', '0', '1');
  await expect(out(page)).toContainText('$100.00');
  for (const [format, sent, ext, signature] of [['md', 'markdown', 'md'], ['html', 'html', 'html'], ['json', 'json', 'json'], ['csv', 'csv', 'csv'],
    ['xlsx', 'xlsx', 'xlsx', '504b0304'], ['pptx', 'pptx', 'pptx', '504b0304'], ['pdf', 'pdf', 'pdf', '255044462d'], ['png', 'png', 'png', '89504e470d0a1a0a'], ['jpg', 'jpeg', 'jpg', 'ffd8']]) {
    await page.locator('#b-dl').click();
    await page.locator('#ok-xf').selectOption(format);
    await page.locator('#ok-xa').setChecked(format !== 'json');
    const file = await download(page, () => page.locator('[data-ok-xgo]').click());
    expect(file.name).toBe(`calculator.loan-emi-result.${ext}`);
    expect(file.bytes.length).toBeGreaterThan(0);
    const text = file.bytes.toString('utf8');
    if (signature) expect(file.bytes.subarray(0, signature.length / 2).toString('hex')).toBe(signature);
    else if (format === 'json') {
      const report = JSON.parse(text);
      expect(report.schema_version).toBe('officekit.result.v1');
      expect(report.results.find(field => field.name === 'monthly_emi').value).toBe(100);
      expect(text).not.toContain('Generated with OfficeKit');
    } else expect(text).toContain('officekit.app');
    const sentBody = last(posts, '/api/export/result');
    expect(sentBody.format).toBe(sent);
    expect(sentBody.include_attribution).toBe(format !== 'json');
    expect(sentBody.tables[0].rows).toHaveLength(12);
    await expect(page.locator('#sheet')).not.toHaveClass(/\bon\b/);
  }
  expect(posts.filter(p => p.path === '/api/export/result')).toHaveLength(9);
});

test('a saved result opens after a restart exactly as saved, without asking the API again', async ({ page }) => {
  const { posts } = await start(page);
  await loan(page, '1200', '0', '1');
  await expect(out(page)).toContainText('$100.00');
  expect(last(posts, '/api/calculator/loan-emi')).toEqual({ principal: 1200, annual_interest_rate: 0, tenure_years: 1 });
  await page.locator('[data-pcsave]').click();
  await expect(page.locator('#toastt')).toHaveText('Saved on this device. Find it in Activity → Saved results.');

  await page.reload();
  await expect(page.locator('#v-start')).toBeVisible();
  const asked = posts.filter(p => p.path.startsWith('/api/calculator/')).length;
  await goHistory(page);
  await expect(page.locator('#v-history .ok-hrec')).toHaveCount(1);
  await page.locator('#v-history .ok-hrec').first().click();
  const det = page.locator('#v-history .ok-hdet');
  await expect(det).toContainText('$100.00');
  await expect(det).toContainText('$1,200.00');
  await expect(det.locator('table')).toHaveCount(1);
  await expect(det.locator('tbody tr')).toHaveCount(12);
  await expect(det.locator('pre')).toHaveCount(0);
  expect(await page.evaluate(() => JSON.parse(localStorage.getItem('officekit.records.v1')).savedResults[0].result.monthly_emi)).toBe(100);

  await page.locator('.abar .btn', { hasText: /^Download$/ }).click();
  await page.locator('#ok-xf').selectOption('md');
  const file = await download(page, () => page.locator('[data-ok-xgo]').click());
  expect(file.name).toBe('calculator.loan-emi-result.md');
  const markdown = file.bytes.toString('utf8');
  expect(markdown).toContain('Loan EMI calculation');
  expect(markdown).toContain('100');
  expect(markdown).toContain('officekit.app');
  // Opening and exporting the saved result worked nothing out again.
  expect(posts.filter(p => p.path.startsWith('/api/calculator/')).length).toBe(asked);
});
