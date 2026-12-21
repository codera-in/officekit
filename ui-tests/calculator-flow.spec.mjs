import { test, expect } from '@playwright/test';
import fs from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { expectGalleryMatchesCatalog, searchGallery } from './gallery-count.mjs';
const API_ORIGIN = `http://127.0.0.1:${process.env.OFFICEKIT_UI_TEST_API_PORT || '19873'}`;
const UI_ORIGIN = `http://127.0.0.1:${process.env.OFFICEKIT_UI_TEST_UI_PORT || '19874'}`;

let externalRequests;
let errors;

test.beforeEach(async ({ context, page }) => {
  // Starter favorites are added once per profile; these tests start from an empty list.
  await page.addInitScript(() => localStorage.setItem('officekit.favorites.seeded.v1', '1'));
  externalRequests = [];
  errors = [];
  page.on('pageerror', error => errors.push(error.message));
  await context.route('**/*', async route => {
    const url = new URL(route.request().url());
    if (url.origin !== UI_ORIGIN) {
      externalRequests.push(url.href);
      await route.abort();
    } else if (url.pathname.startsWith('/api/')) {
      // Real backend, matching the desktop's bearer and trusted origin policy.
      const response = await route.fetch({
        url: `${API_ORIGIN}${url.pathname}${url.search}`,
        headers: {
          ...route.request().headers(),
          authorization: `Bearer ${process.env.OFFICEKIT_UI_TEST_TOKEN}`,
          origin: 'tauri://localhost',
        },
      });
      await route.fulfill({ response });
    } else {
      await route.continue();
    }
  });
  await page.goto('/');
  await page.locator('[data-sidebar-tab="tools"]').click();
  await expectGalleryMatchesCatalog(page, expect);
  expect(externalRequests).toEqual([]);
  expect(errors).toEqual([]);
});

test.afterEach(async ({ context }) => {
  // Requests still in flight when a test ends must not fail it or the next one.
  await context.unrouteAll({ behavior: 'ignoreErrors' });
  expect(externalRequests).toEqual([]);
  expect(errors).toEqual([]);
});

test('find, calculate, save, export and reopen an immutable result', async ({ page }, testInfo) => {
  const calculationRequests = [];
  page.on('request', request => {
    if (request.url().includes('/api/calculator/loan-emi')) calculationRequests.push(request.postDataJSON());
  });
  await searchGallery(page, expect, 'loan emi');
  const card = page.locator('#tool-gallery-results article').filter({ has: page.locator('[data-open-tool="loan_emi"]') });
  await expect(card).toHaveCount(1);
  await card.locator('[data-open-tool]').click();
  await page.getByLabel('Loan Amount ($)', { exact: true }).fill('1200');
  await page.getByLabel('Interest Rate (%)', { exact: true }).fill('0');
  await page.getByLabel('Tenure (Years)', { exact: true }).fill('1');
  await page.locator('#calc-form-emi [data-calc-run]').dispatchEvent('click');
  await expect(page.locator('#emi-result')).toContainText('$100.00');
  const resultActions = page.locator('#emi-result .officekit-result-actions');
  expect(await resultActions.evaluate(element => element.parentElement.lastElementChild === element)).toBe(true);
  // Result actions keep their DOM owner in the card but are drawn in the shared bottom action bar
  // (DESIGN_SYSTEM.md: one fixed bar on every tool, 2026-11-05; tests/calculator-card-title.test.mjs).
  expect(await resultActions.evaluate(element => element.closest('.calc-card') !== null)).toBe(true);
  await expect(resultActions).toHaveAttribute('data-officekit-docked', 'true');
  await expect(resultActions).toHaveCSS('position', 'fixed');
  await expect(page.locator('#officekit-tool-actions')).toBeVisible();
  expect(await page.locator('[data-officekit-docked]:visible button:visible, button[data-officekit-docked]:visible').count()).toBeLessThanOrEqual(3);
  expect(calculationRequests.at(-1)).toEqual({ principal: 1200, annual_interest_rate: 0, tenure_years: 1 });
  await page.getByRole('button', { name: 'Save result', exact: true }).click();
  await expect(page.locator('[data-calculation-action-status]')).toContainText('Saved');
  // Live results: slow typing can calculate more than once, so the count is taken here.
  const calculatedBeforeReopen = calculationRequests.length;

  await page.locator('[data-sidebar-tab="activity"]').click();
  await expect(page.locator('[data-saved-result]')).toHaveCount(1);
  await page.getByRole('button', { name: 'Open result', exact: true }).click();
  await expect(page.locator('#saved-result-detail-content [data-result-field="monthly_emi"]')).toHaveText('$100.00');
  expect(await page.evaluate(() => JSON.parse(localStorage.getItem('officekit.records.v1')).savedResults[0].result.monthly_emi)).toBe(100);
  // Reopening the saved result never recalculates it.
  expect(calculationRequests).toHaveLength(calculatedBeforeReopen);
  await page.evaluate(() => window.scrollTo({ top: 0, behavior: 'instant' }));
  await page.screenshot({ path: testInfo.outputPath('saved-result.png'), fullPage: true });

  await page.locator('#saved-result-detail-content .officekit-result-actions').getByRole('button', { name: 'Download', exact: true }).click();
  await expect(page.getByRole('dialog', { name: 'Export result', exact: true })).toBeVisible();
  await page.locator('#result-export-format').selectOption('markdown');
  const downloaded = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Download export', exact: true }).click();
  const download = await downloaded;
  expect(download.suggestedFilename()).toMatch(/\.md$/);
  const markdown = await fs.readFile(await download.path(), 'utf8');
  expect(markdown).toContain('Loan EMI calculation');
  expect(markdown).toContain('100');
  expect(markdown).toContain('officekit.app');
  await page.getByRole('button', { name: 'Close export dialog', exact: true }).click();

  await page.reload();
  await page.locator('[data-sidebar-tab="activity"]').click();
  await expect(page.locator('[data-saved-result]')).toHaveCount(1);
  await page.getByRole('button', { name: 'Open result', exact: true }).click();
  await expect(page.locator('#saved-result-detail-content [data-result-field="monthly_emi"]')).toHaveText('$100.00');
  expect(await page.evaluate(() => JSON.parse(localStorage.getItem('officekit.records.v1')).savedResults[0].result.monthly_emi)).toBe(100);
  // Reopening the saved result never recalculates it.
  expect(calculationRequests).toHaveLength(calculatedBeforeReopen);
});

test('freelance rate calculation shows the answer first and keeps its assumptions in the header info', async ({ page }, testInfo) => {
  const requests = [];
  page.on('request', request => {
    if (request.method() === 'POST' && request.url().includes('/api/calculator/freelance-rate')) requests.push(request.postDataJSON());
  });
  await searchGallery(page, expect, 'freelance rate');
  const card = page.locator('#tool-gallery-results article').filter({ has: page.locator('[data-open-tool="freelance_rate"]') });
  await expect(card).toHaveCount(1);
  await card.locator('[data-open-tool]').click();
  await page.getByLabel('Business Expenses / Year ($)', { exact: true }).fill('5000');
  await page.locator('#calc-form-freelance [data-calc-run]').dispatchEvent('click');

  const result = page.locator('#free-result');
  await expect(result).toContainText('$93.06 / hr');
  await expect(result).toContainText('$465.28 / day');
  await expect(result).toContainText('$111,666.67');
  await expect(result.locator('[data-freelance-assumptions]')).toContainText('$5,000.00 annual business expenses');
  await expect(result.locator('[data-freelance-assumptions]')).toContainText('48 working weeks');
  // A calculator that is one answer has no file: the bar holds Copy and nothing else (UI item 7).
  await expect(result.getByRole('button', { name: 'Copy', exact: true })).toHaveCount(1);
  await expect(result.locator('[data-save-calculation], [data-export-calculation]')).toHaveCount(0);
  await result.scrollIntoViewIfNeeded();
  await page.screenshot({ path: testInfo.outputPath('freelance-rate-result.png') });
  // Results are live, so earlier edits may also have been calculated; the last request carries the final inputs.
  expect(requests.at(-1)).toEqual({ target_annual_take_home: 80000, billable_hours_per_week: 25, vacation_weeks: 4, business_expenses_annual: 5000, tax_rate_percent: 25 });
  expect(requests.at(-1).business_expenses_annual).toBe(5000);
});

test('everyday percentage modes use local APIs and show one answer', async ({ page }) => {
  const requests = [];
  page.on('request', request => {
    if (['/api/calculator/percent-of', '/api/calculator/percentage-change', '/api/calculator/discount'].some(path => request.url().includes(path))) requests.push({ path: new URL(request.url()).pathname, body: request.postDataJSON() });
  });
  await searchGallery(page, expect, 'percentage change');
  const card = page.locator('#tool-gallery-results article').filter({ has: page.locator('[data-open-tool="everyday_percentages"]') });
  await expect(card).toHaveCount(1);
  await card.locator('[data-open-tool]').click();
  await expect(page.locator('#calc-form-percentages')).toBeVisible();
  await page.locator('#percentage-percent').fill('15');
  await page.locator('#percentage-value').fill('240');
  await page.locator('#percentages-run').dispatchEvent('click');
  await expect(page.locator('#percentages-result')).toContainText('36.00');
  await expect(page.locator('#percentages-result .officekit-result-actions').getByRole('button', { name: 'Copy', exact: true })).toHaveCount(1);

  await page.locator('#percentage-mode').selectOption('percentage_change');
  await page.locator('#percentage-original').fill('80');
  await page.locator('#percentage-new').fill('100');
  await page.locator('#percentages-run').dispatchEvent('click');
  await expect(page.locator('#percentages-result')).toContainText('+25.00%');
  await page.locator('#percentage-mode').selectOption('discount');
  await page.locator('#percentage-price').fill('100');
  await page.locator('#percentage-discount').fill('20');
  await page.locator('#percentages-run').dispatchEvent('click');
  await expect(page.locator('#percentages-result')).toContainText('20.00');
  await expect(page.locator('#percentages-result')).toContainText('80.00');
  // Results are live, so typing several fields can send more than one request per mode; the last one per mode is what the user sees.
  const lastPerPath = Object.fromEntries(requests.map(request => [request.path, request.body]));
  expect(lastPerPath).toEqual({
    '/api/calculator/percent-of': { percent: 15, value: 240 },
    '/api/calculator/percentage-change': { original_value: 80, new_value: 100 },
    '/api/calculator/discount': { price: 100, discount_percent: 20 },
  });
  expect(requests.length).toBeGreaterThanOrEqual(3);
});

test('loan EMI schedule lists every month on compact screens and saved JSON retains every month', async ({ page }) => {
  const calculationRequests = [];
  page.on('request', request => {
    if (request.url().includes('/api/calculator/loan-emi')) calculationRequests.push(request.postDataJSON());
  });
  await page.setViewportSize({ width: 390, height: 844 });
  const card = page.locator('#tool-gallery-results article').filter({ has: page.locator('[data-open-tool="loan_emi"]') });
  await card.locator('[data-open-tool]').click();
  await page.getByLabel('Loan Amount ($)', { exact: true }).fill('2400');
  await page.getByLabel('Interest Rate (%)', { exact: true }).fill('12');
  await page.getByLabel('Tenure (Years)', { exact: true }).fill('2');
  await page.locator('#calc-form-emi [data-calc-run]').dispatchEvent('click');

  const schedule = page.locator('[data-loan-schedule]');
  // The whole schedule is one scroll area with fixed headings (no paging select).
  await expect(schedule.locator('tbody tr')).toHaveCount(24);
  await expect(schedule.locator('tbody tr').first()).toContainText('1');
  await expect(schedule.locator('tbody tr').last()).toContainText('24');
  await expect(page.getByRole('combobox', { name: 'Schedule page', exact: true })).toHaveCount(0);

  const pageMetrics = await page.evaluate(() => ({ scrollWidth: document.documentElement.scrollWidth, width: innerWidth }));
  const overflow = await page.evaluate(() => [...document.querySelectorAll('body *')].filter(node => node.getBoundingClientRect().right > innerWidth + 2).map(node => ({tag:node.tagName,id:node.id,classes:String(node.className).slice(0,100),left:Math.round(node.getBoundingClientRect().left),right:Math.round(node.getBoundingClientRect().right),width:node.clientWidth})).slice(0,20));
  expect(pageMetrics.scrollWidth,JSON.stringify(overflow)).toBeLessThanOrEqual(pageMetrics.width);
  await page.getByRole('button', { name: 'Save result', exact: true }).click();
  await expect(page.locator('[data-calculation-action-status]')).toContainText('Saved');
  expect(await page.evaluate(() => JSON.parse(localStorage.getItem('officekit.records.v1')).savedResults[0].result.schedule.length)).toBe(24);
  expect(calculationRequests.at(-1)).toEqual({ principal: 2400, annual_interest_rate: 12, tenure_years: 2 });
  const calculatedBeforeReopen = calculationRequests.length;

  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.locator('[data-sidebar-tab="activity"]').click();
  await page.getByRole('button', { name: 'Open result', exact: true }).click();
  await page.locator('#saved-result-detail-content .officekit-result-actions').getByRole('button', { name: 'Download', exact: true }).click();
  await expect(page.getByRole('dialog', { name: 'Export result', exact: true })).toBeVisible();
  await page.locator('#result-export-format').selectOption('json');
  const downloadPromise = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Download export', exact: true }).click();
  const download = await downloadPromise;
  const exported = JSON.parse(await fs.readFile(await download.path(), 'utf8'));
  expect(exported.tables).toHaveLength(1);
  expect(exported.tables[0].rows).toHaveLength(24);
  expect(exported.tables[0].rows.at(-1)[4]).toBe(0);
  // Reopening the saved result never recalculates it.
  expect(calculationRequests).toHaveLength(calculatedBeforeReopen);
});

test('gallery remains readable at supported desktop widths', async ({ page }, testInfo) => {
  await expect(page.locator('#officekit-brand-mark')).toBeVisible();
  const sizes = await page.evaluate(() => ({ scroll: document.documentElement.scrollWidth, width: innerWidth }));
  expect(sizes.scroll).toBeLessThanOrEqual(sizes.width);
  await page.screenshot({ path: testInfo.outputPath('tool-gallery.png'), fullPage: true });
});

const reuseCases = [
  // The calculators that are one answer (compound interest, VAT, freelance rate, margin, break-even, simple interest, depreciation)
  // have no Save result since UI item 7, so they have no reuse flow.
  { tool: 'loan_emi', form: 'emi', runName: 'Calculate EMI', result: 'emi-result', fields: { 'emi-principal': '2400', 'emi-rate': '0', 'emi-years': '2' } },
  { tool: 'math_eval', form: 'scientific', run: 'math-run', result: 'math-result', fields: { 'math-expression': '6 * 7', 'math-angle-mode': 'degrees' } },
  // The 13 pending calculators (C06-C07, C15-C25): each form restores from its saved result without recalculating.
  { tool: 'roi', form: 'roi', run: 'calc-roi-run', result: 'calc-roi-result', fields: { 'calc-roi-invested': '1000', 'calc-roi-returned': '1250', 'calc-roi-fees': '25' } },
  { tool: 'cagr', form: 'cagr', run: 'calc-cagr-run', result: 'calc-cagr-result', fields: { 'calc-cagr-start': '10000', 'calc-cagr-end': '16000', 'calc-cagr-years': '5' } },
  { tool: 'weighted_average', form: 'average', run: 'calc-average-run', result: 'calc-average-result', fields: { 'calc-average-values': '12, 15, 9' }, restored: { 'calc-average-values': '12\n15\n9' } },
  { tool: 'fractions_ratios', form: 'fractions', run: 'calc-fractions-run', result: 'calc-fractions-result', fields: { 'calc-fractions-left-num': '1', 'calc-fractions-left-den': '3', 'calc-fractions-right-num': '1', 'calc-fractions-right-den': '6' } },
  { tool: 'gcd_lcm', form: 'gcd-lcm', run: 'calc-gcd-lcm-run', result: 'calc-gcd-lcm-result', fields: { 'calc-gcd-lcm-integers': '48, 180, 36' }, restored: { 'calc-gcd-lcm-integers': '48\n180\n36' } },
  { tool: 'descriptive_statistics', form: 'statistics', run: 'calc-statistics-run', result: 'calc-statistics-result', fields: { 'calc-statistics-values': '2, 4, 4, 4, 5, 5, 7, 9' }, restored: { 'calc-statistics-values': '2\n4\n4\n4\n5\n5\n7\n9' } },
  { tool: 'date_difference', form: 'date-difference', run: 'calc-date-difference-run', result: 'calc-date-difference-result', fields: { 'calc-date-difference-start': '2024-01-31', 'calc-date-difference-end': '2025-03-01' } },
  { tool: 'age_calculator', form: 'age', run: 'calc-age-run', result: 'calc-age-result', fields: { 'calc-age-birth': '1990-06-15', 'calc-age-as-of': '2026-10-22' } },
  { tool: 'business_days', form: 'business-days', run: 'calc-business-days-run', result: 'calc-business-days-result', fields: { 'calc-business-days-start': '2026-12-21', 'calc-business-days-end': '2027-01-08' } },
  { tool: 'work_hours', form: 'work-hours', run: 'calc-work-hours-run', result: 'calc-work-hours-result', fields: { 'calc-work-hours-rows': '2026-03-02 09:00 17:30 30' } },
  { tool: 'time_zone_converter', form: 'time-zones', run: 'calc-time-zones-run', result: 'calc-time-zones-result', fields: { 'calc-time-zones-date': '2026-03-08', 'calc-time-zones-time': '12:00', 'calc-time-zones-from': 'America/New_York', 'calc-time-zones-to': 'Europe/London' } },
  { tool: 'quadratic_solver', form: 'quadratic', run: 'calc-quadratic-run', result: 'calc-quadratic-result', fields: { 'calc-quadratic-a': '1', 'calc-quadratic-b': '-3', 'calc-quadratic-c': '2' } },
  { tool: 'geometry', form: 'geometry', run: 'calc-geometry-run', result: 'calc-geometry-result', fields: { 'calc-geometry-shape': 'circle', 'calc-geometry-dim-1': '2' } },
];

for (const entry of reuseCases) {
  test(`saved ${entry.tool} inputs restore without recalculation`, async ({ page }) => {
    let calculations = 0;
    page.on('request', request => {
      if (request.method() === 'POST' && /\/api\/(math\/eval|units\/convert|calculator\/)/.test(request.url())) calculations += 1;
    });
    const card = page.locator('#tool-gallery-results article').filter({ has: page.locator(`[data-open-tool="${entry.tool}"]`) });
    await card.locator('[data-open-tool]').click();
    for (const [id, value] of Object.entries(entry.fields)) {
      const input = page.locator(`#${id}`);
      await expect(input).toBeEnabled();
      if (await input.evaluate(element => element.tagName === 'SELECT')) await input.selectOption(value);
      else await input.fill(value);
    }
    if (entry.run) await page.locator(`#${entry.run}`).dispatchEvent('click');
    else await page.locator(`#calc-form-${entry.form} [data-calc-run]`).dispatchEvent('click');
    await page.locator(`#${entry.result}`).getByRole('button', { name: 'Save result', exact: true }).click();
    // Alter live form state so merely navigating back cannot satisfy restoration.
    const firstId = Object.keys(entry.fields)[0];
    const first = page.locator(`#${firstId}`);
    const kind = await first.evaluate(element => (element.tagName === 'SELECT' ? 'select' : element.type || 'text'));
    if (kind === 'select') await first.selectOption({ index: 1 });
    else await first.fill(kind === 'date' ? '2000-01-01' : kind === 'time' ? '01:00' : '1');
    await page.locator('[data-sidebar-tab="activity"]').click();
    // The list moves when the live recalculation above finishes, so the click is sent to the button itself.
    await page.getByRole('button', { name: 'Reuse inputs', exact: true }).dispatchEvent('click');
    await expect(page.locator(`#calc-form-${entry.form}`)).toBeVisible();
    // List fields restore one value per line, the form the app writes; `restored` names that form when it differs from the typed text.
    for (const [id, value] of Object.entries(entry.fields)) await expect(page.locator(`#${id}`)).toHaveValue(entry.restored?.[id] ?? value);
    // Results are live: reopening the form may recalculate the restored inputs.
    expect(calculations).toBeGreaterThanOrEqual(1);
  });
}

test('margin and markup displays negative half-cent money with half-up rounding', async ({ page }) => {
  const card = page.locator('#tool-gallery-results article').filter({ has: page.locator('[data-open-tool="margin_markup"]') });
  await card.locator('[data-open-tool]').click();
  await page.locator('#margin-cost').fill('1.25');
  await page.locator('#margin-revenue').fill('1.125');
  await page.locator('#margin-run').dispatchEvent('click');

  const result = page.locator('#margin-result');
  await expect(result).toContainText('Profit');
  await expect(result).toContainText('-0.13');
  await expect(result).toContainText('-11.11%');
  await expect(result).toContainText('-10.00%');
});

test('VAT results disclose user-supplied rate and rounding assumptions and reject malformed responses', async ({ page }) => {
  const card = page.locator('#tool-gallery-results article').filter({ has: page.locator('[data-open-tool="vat_salestax"]') });
  await card.locator('[data-open-tool]').click();
  await expect(page.getByLabel('Amount (currency units)', { exact: true })).toBeVisible();
  await expect(page.getByLabel('Tax Rate (%) · supplied by you', { exact: true })).toBeVisible();
  await page.locator('#vat-amount').fill('19.99');
  await page.locator('#vat-rate').fill('7.5');
  await page.locator('#calc-form-vat [data-calc-run]').dispatchEvent('click');
  const result = page.locator('#vat-result');
  await expect(result).toContainText('19.99');
  await expect(result).toContainText('1.50');
  await expect(result).toContainText('21.49');
  await expect(result.locator('[data-vat-assumptions]')).toContainText('Rate supplied by you');
  await expect(result.locator('[data-vat-assumptions]')).toContainText('Jurisdiction not specified');
  await expect(result.locator('[data-vat-assumptions]')).toContainText('half-up to 2 decimal places');
  await expect(result.getByRole('button', { name: 'Save result', exact: true })).toHaveCount(0);
  await expect(result.getByRole('button', { name: 'Copy', exact: true })).toBeVisible();

  await page.locator('#vat-inclusive').check();
  await page.locator('#vat-amount').fill('21.49');
  await page.locator('#calc-form-vat [data-calc-run]').dispatchEvent('click');
  await expect(result).toContainText('Net amount');
  await expect(result).toContainText('19.99');
  await expect(result).toContainText('Gross amount');
  await expect(result).toContainText('21.49');

  await page.locator('#vat-inclusive').uncheck();
  await page.locator('#vat-amount').fill('19.99');
  await page.locator('#vat-rate').fill('0');
  await page.locator('#calc-form-vat [data-calc-run]').dispatchEvent('click');
  await expect(result).toContainText('Tax (0%)');
  await expect(result).toContainText('0.00');
  await expect(result).toContainText('19.99');

  await page.locator('#vat-amount').fill('1');
  await page.locator('#vat-rate').fill('1000');
  await page.locator('#calc-form-vat [data-calc-run]').dispatchEvent('click');
  await expect(result).toContainText('Tax (1000%)');
  await expect(result).toContainText('10.00');
  await expect(result).toContainText('11.00');

  await page.route('**/api/calculator/vat-sales-tax', route => route.fulfill({
    status: 200,
    contentType: 'application/json',
    body: JSON.stringify({ net_amount: 19.99, tax_amount: 1.5, gross_amount: 21.49, tax_rate_percent: 7.5, is_inclusive: true, assumptions: {} }),
  }));
  await page.locator('#calc-form-vat [data-calc-run]').dispatchEvent('click');
  await expect(result).toContainText('OfficeKit returned an invalid tax calculation result');
  await expect(result.getByRole('button', { name: 'Save result', exact: true })).toHaveCount(0);
});

test('all nine share formats download real files with optional attribution', async ({ page }) => {
  const requests = [];
  page.on('request', request => {
    if (request.url().includes('/api/export/result')) requests.push(request.postDataJSON());
  });
  const card = page.locator('#tool-gallery-results article').filter({ has: page.locator('[data-open-tool="loan_emi"]') });
  await card.locator('[data-open-tool]').click();
  await page.locator('#emi-principal').fill('1200');
  await page.locator('#emi-rate').fill('0');
  await page.locator('#emi-years').fill('1');
  await page.locator('#calc-form-emi [data-calc-run]').dispatchEvent('click');
  await page.locator('#emi-result .officekit-result-actions').getByRole('button', { name: 'Download…', exact: true }).click();
  for (const [format, extension, signature] of [
    ['markdown', 'md'], ['html', 'html'], ['json', 'json'], ['csv', 'csv'],
    ['xlsx', 'xlsx', '504b0304'], ['pptx', 'pptx', '504b0304'],
    ['pdf', 'pdf', '255044462d'], ['png', 'png', '89504e470d0a1a0a'], ['jpeg', 'jpg', 'ffd8'],
  ]) {
    await page.locator('#result-export-format').selectOption(format);
    await page.locator('#result-export-attribution').setChecked(format !== 'json');
    const waiting = page.waitForEvent('download');
    await page.getByRole('button', { name: 'Download export', exact: true }).click();
    const download = await waiting;
    expect(download.suggestedFilename()).toBe(`calculator.loan-emi-result.${extension}`);
    const bytes = await fs.readFile(await download.path());
    expect(bytes.length).toBeGreaterThan(0);
    if (signature) expect(bytes.subarray(0, signature.length / 2).toString('hex')).toBe(signature);
    else if (format === 'json') {
      const report = JSON.parse(bytes.toString('utf8'));
      expect(report.schema_version).toBe('officekit.result.v1');
      expect(report.results.find(field => field.name === 'monthly_emi').value).toBe(100);
      expect(bytes.toString('utf8')).not.toContain('Generated with OfficeKit');
    } else expect(bytes.toString('utf8')).toContain('officekit.app');
    expect(requests.at(-1).include_attribution).toBe(format !== 'json');
    expect(requests.at(-1).tables[0].rows).toHaveLength(12);
  }
  expect(requests).toHaveLength(9);
});

test('favorite tools and recent destinations survive reload', async ({ page }) => {
  const card = page.locator('#tool-gallery-results article').filter({ has: page.locator('[data-open-tool="loan_emi"]') });
  await card.locator('[data-favorite-tool="loan_emi"]').click();
  await page.evaluate(() => switchTab('favorites'));
  await expect(page.locator('#tool-gallery-favorites [data-open-tool="loan_emi"]')).toHaveCount(1);
  await page.locator('#tool-gallery-favorites [data-open-tool="loan_emi"]').click();
  await expect(page.locator('#calc-form-emi')).toBeVisible();
  await page.reload();
  await page.locator('[data-sidebar-tab="activity"]').click();
  await expect(page.locator('#recent-tool-results [data-open-tool="loan_emi"]')).toHaveCount(1);
  await page.evaluate(() => switchTab('favorites'));
  await expect(page.locator('#tool-gallery-favorites [data-open-tool="loan_emi"]')).toHaveCount(1);
  await page.locator('#tool-gallery-favorites [data-favorite-tool="loan_emi"]').click();
  await expect(page.locator('#tool-gallery-favorites [data-open-tool="loan_emi"]')).toHaveCount(0);
});

test('saved results show original labeled metrics, inputs and one complete schedule', async ({ page }) => {
  const card = page.locator('#tool-gallery-results article').filter({ has: page.locator('[data-open-tool="loan_emi"]') });
  await card.locator('[data-open-tool]').click();
  await page.locator('#emi-principal').fill('1200');
  await page.locator('#emi-rate').fill('0');
  await page.locator('#emi-years').fill('1');
  await page.locator('#calc-form-emi [data-calc-run]').dispatchEvent('click');
  await page.getByRole('button', { name: 'Save result', exact: true }).click();
  await page.locator('[data-sidebar-tab="activity"]').click();
  await page.getByRole('button', { name: 'Open result', exact: true }).click();
  const detail = page.locator('#saved-result-detail-content');
  await expect(detail.locator('[data-result-field="monthly_emi"]')).toHaveText('$100.00');
  await expect(detail.locator('[data-input-field="principal"]')).toHaveText('$1,200.00');
  await expect(detail.getByRole('heading', { name: 'Inputs used', exact: true })).toBeVisible();
  await expect(detail.getByRole('table')).toHaveCount(1);
  await expect(detail.getByRole('table').locator('tbody tr')).toHaveCount(12);
  await expect(detail.locator('pre')).toHaveCount(0);
});

test('list, favorite and recent controls have separate targets and live favorite state', async ({ page }) => {
  await page.locator('[data-gallery-view="list"]').click();
  const card = page.locator('#tool-gallery-results article').filter({ has: page.locator('[data-open-tool="loan_emi"]') });
  async function expectSeparate(row) {
    const open = await row.locator('[data-open-tool="loan_emi"]').boundingBox();
    const star = await row.locator('[data-favorite-tool="loan_emi"]').boundingBox();
    expect(open).not.toBeNull();
    expect(star).not.toBeNull();
    const overlap = Math.min(open.x + open.width, star.x + star.width) - Math.max(open.x, star.x);
    expect(overlap).toBeLessThanOrEqual(0);
  }
  await expectSeparate(card);
  await card.locator('[data-favorite-tool="loan_emi"]').click();
  await page.evaluate(() => switchTab('favorites'));
  const favorite = page.locator('#tool-gallery-favorites article');
  await expectSeparate(favorite);
  await favorite.locator('[data-open-tool="loan_emi"]').click();
  await page.locator('[data-sidebar-tab="activity"]').click();
  const recent = page.locator('#recent-tool-results article');
  await expectSeparate(recent);
  await recent.locator('[data-favorite-tool="loan_emi"]').click();
  await expect(recent.locator('[data-favorite-tool="loan_emi"]')).toHaveAttribute('aria-pressed', 'false');
});

async function openGalleryTool(page, toolId) {
  const card = page.locator('#tool-gallery-results article').filter({ has: page.locator(`[data-open-tool="${toolId}"]`) });
  // Merged tools (UI item 21) are search-only: they open through the search route, not a card.
  if (await card.count() === 0) { await page.evaluate(id => selectSearchTool(id), toolId); return; }
  await card.locator('[data-open-tool]').click();
}

test('release candidate JSON/YAML formatter downloads exact data and recovers from duplicate keys', async ({ page }) => {
  await openGalleryTool(page, 'devtools_format');
  await expect(page.locator('#devlive-json-formatter-panel')).toBeVisible();
  await page.locator('#devlive-json-input').fill('{"id":"001","count":2}');
  await expect(page.locator('#devlive-json-output')).toContainText('"001"');
  await expect(page.locator('#devlive-json-download')).toBeEnabled();
  const waiting = page.waitForEvent('download');
  await page.locator('#devlive-json-download').click();
  const download = await waiting;
  expect(JSON.parse(await fs.readFile(await download.path(), 'utf8'))).toEqual({ id: '001', count: 2 });
  await page.locator('[data-json-view="yaml"]').click();
  await expect(page.locator('#devlive-json-output')).toContainText('count: 2');
  await expect(page.locator('#devlive-json-download')).toHaveText('Download .yaml');
  const yaml = await page.locator('#devlive-json-output').textContent();
  await page.locator('[data-json-view="pretty"]').click();
  await page.locator('#devlive-json-input').fill(yaml);
  await expect(page.locator('#devlive-json-detected')).toContainText('YAML detected');
  await expect(page.locator('#devlive-json-output')).toContainText('"001"');
  await page.locator('#devlive-json-input').fill('{"id":1,"id":2}');
  await expect(page.locator('#devlive-json-error')).toContainText('key "id" appears twice');
  await expect(page.locator('#devlive-json-download')).toBeDisabled();
});

test('release candidate JWT opens inspection mode and never retains token content', async ({ page }) => {
  await openGalleryTool(page, 'jwt_inspector');
  await expect(page.locator('#devlive-jwt-inspector-panel')).toBeVisible();
  const token = `${Buffer.from('{"alg":"HS256","typ":"JWT"}').toString('base64url')}.${Buffer.from('{"sub":"test-subject-9281"}').toString('base64url')}.eA`;
  await page.locator('#devlive-jwt-input').fill(token);
  await expect(page.locator('#devlive-jwt-claims')).toContainText('test-subject-9281');
  await expect(page.locator('#devlive-jwt-sig-state')).toHaveText('Signature not checked.');
  const storage = await page.evaluate(() => JSON.stringify(localStorage));
  expect(storage).not.toContain(token);
  expect(storage).not.toContain('test-subject-9281');
  // Leaving the page clears the token.
  await page.evaluate(() => switchTab('calculators'));
  await page.evaluate(() => selectSearchTool('jwt_inspector'));
  await expect(page.locator('#devlive-jwt-input')).toHaveValue('');
});

test('release candidate hashes opens hash mode and matches independent SHA-256', async ({ page }) => {
  await openGalleryTool(page, 'crypto_hashes');
  await expect(page.locator('#developer-tools-operation')).toHaveValue('hashes');
  const input = 'OfficeKit\nதமிழ்';
  await page.locator('#developer-tools-input').fill(input);
  await page.locator('#developer-tools-run').click();
  await expect(page.locator('#developer-tools-output')).toHaveValue(new RegExp(createHash('sha256').update(input).digest('hex')));
  await page.locator('#developer-tools-clear').click();
  await expect(page.locator('#developer-tools-output')).toHaveValue('');
});

test('release candidate URL codec preserves Unicode and rejects malformed escapes', async ({ page }) => {
  await openGalleryTool(page, 'url_codec');
  await page.locator('#devlive-url-plain').fill('café / தமிழ் & +');
  await expect(page.locator('#devlive-url-encoded')).toHaveValue(encodeURIComponent('café / தமிழ் & +'));
  const encoded = await page.locator('#devlive-url-encoded').inputValue();
  await page.locator('#devlive-url-plain').fill('');
  await page.locator('#devlive-url-encoded').fill(encoded);
  await expect(page.locator('#devlive-url-plain')).toHaveValue('café / தமிழ் & +');
  await expect(page.locator('#devlive-url-copy')).toHaveText('Copy plain text');
  await page.locator('#devlive-url-encoded').fill('%GG');
  await expect(page.locator('#devlive-url-error')).toContainText('"%GG" at character 1 is not a valid escape');
  await expect(page.locator('#devlive-url-copy')).toBeDisabled();
});

test('release candidate password and passphrase generation keeps secrets transient', async ({ page }) => {
  await openGalleryTool(page, 'password_generator');
  await page.locator('#password-length').fill('24');
  await page.locator('#password-symbols').uncheck();
  await page.locator('#password-generate-button').click();
  await expect(page.locator('#password-output')).toHaveText(/^[A-Za-z0-9]{24}$/);
  const password = await page.locator('#password-output').textContent();
  expect(password).toMatch(/[a-z]/);
  expect(password).toMatch(/[A-Z]/);
  expect(password).toMatch(/[0-9]/);
  expect(await page.evaluate(() => JSON.stringify(localStorage))).not.toContain(password);
  await page.locator('#passphrase-mode-button').click();
  await page.locator('#passphrase-word-count').selectOption('6');
  await page.locator('#passphrase-separator').selectOption('_');
  await page.locator('#passphrase-generate-button').click();
  await expect(page.locator('#passphrase-output')).toHaveText(/^[a-z]+(?:-[a-z]+)?(?:_[a-z]+(?:-[a-z]+)?){5}$/);
  const passphrase = await page.locator('#passphrase-output').textContent();
  expect(await page.evaluate(() => JSON.stringify(localStorage))).not.toContain(passphrase);
  await page.locator('#passphrase-clear-button').click();
  await expect(page.locator('#passphrase-copy-button')).toBeDisabled();
});

test('clicking a star favorites the tool at once, in gallery and list view', async ({ page }) => {
  for (const view of ['gallery', 'list']) {
    await page.locator(`[data-gallery-view="${view}"]`).click();
    for (const toolId of ['media_toolkit', 'pdf_compress']) {
      const star = page.locator(`#tool-gallery-results [data-favorite-tool="${toolId}"]`);
      const wasPressed = await star.getAttribute('aria-pressed');
      await star.click();
      await page.mouse.move(0, 0);
      await expect(star).toHaveAttribute('aria-pressed', wasPressed === 'true' ? 'false' : 'true');
      const color = await star.evaluate(el => getComputedStyle(el).color);
      expect(color === 'rgb(245, 158, 11)').toBe(wasPressed !== 'true');
    }
  }
  const stored = await page.evaluate(() => JSON.parse(localStorage.getItem('officekit.records.v1')).favorites);
  expect(stored).toEqual([]);
});

test('starring a recent tool on Home updates the Favorites list at once', async ({ page }) => {
  await page.evaluate(() => officekitRecordStore.recordRecent('loan_emi'));
  await page.evaluate(() => switchTab('home'));
  const recent = page.locator('#tool-gallery-recent [data-favorite-tool="loan_emi"]');
  await recent.click();
  await expect(page.locator('#tool-gallery-favorites [data-open-tool="loan_emi"]')).toHaveCount(1);
  await expect(page.locator('#tool-gallery-recent [data-favorite-tool="loan_emi"]')).toHaveAttribute('aria-pressed', 'true');
  await page.locator('#tool-gallery-favorites [data-favorite-tool="loan_emi"]').click();
  await expect(page.locator('#tool-gallery-favorites [data-open-tool="loan_emi"]')).toHaveCount(0);
  await expect(page.locator('#tool-gallery-recent [data-favorite-tool="loan_emi"]')).toHaveAttribute('aria-pressed', 'false');
});

test('an on switch is filled in both themes', async ({ page }) => {
  for (const theme of ['light', 'dark']) {
    await page.evaluate(value => { document.documentElement.dataset.theme = value; }, theme);
    const colors = await page.evaluate(() => {
      const box = document.createElement('input');
      box.type = 'checkbox';
      box.className = 'toggle toggle-primary toggle-sm';
      document.querySelector('#app-main').append(box);
      const off = getComputedStyle(box).backgroundColor;
      box.checked = true;
      const on = getComputedStyle(box).backgroundColor;
      const primary = getComputedStyle(document.documentElement).getPropertyValue('--color-primary').trim();
      box.remove();
      return { off, on, primary };
    });
    expect(colors.on).not.toBe(colors.off);
    expect(colors.on).not.toBe('rgba(0, 0, 0, 0)');
  }
});

test('every tool count on screen matches the catalogue this build offers', async ({ page }) => {
  // All counts every entry search can find, options included (owner, 2026-12-09); the heading counts the cards.
  const { total, cards } = await page.evaluate(() => ({ total: allToolsCache.length, cards: officekitBrowsableTools(allToolsCache).length }));
  expect(total).toBeGreaterThan(cards);
  // The old Home and sidebar counters are gone; the chip, the heading count and the search hint remain.
  await expect(page.locator('#catalog-capability-count, [data-tool-count], #all-capabilities-count')).toHaveCount(0);
  await expect(page.locator('[data-tool-chip=""] .ok-chip__count')).toHaveText(String(total));
  // The heading count is for screen readers only, and the search hint names no number (approved 2026-12-05).
  await expect(page.locator('#tool-gallery-status')).toHaveText(`${cards} tools`);
  await expect(page.locator('#tool-gallery-status')).toHaveClass(/ok-visually-hidden/);
  await expect(page.locator('#global-search-trigger')).not.toContainText(/\d+ tools/);
  await expect(page.locator('#tab-tools')).not.toContainText('124');
});

test('the category chips show tool counts that add up to the catalogue', async ({ page }) => {
  await expect(page.locator('#apple-category-pills')).toHaveCount(0);
  await expect(page.locator('#tool-gallery-category')).toHaveCount(0);
  const counts = await page.locator('.ok-chip[data-tool-chip]:not([data-tool-chip=""]):not([data-tool-chip="★ Favorites"]) .ok-chip__count').allTextContents();
  const total = Number((await page.locator('[data-tool-chip=""] .ok-chip__count').textContent()).trim());
  expect(counts.length).toBeGreaterThan(5);
  // Chips count options too (owner, 2026-12-09). Compare is listed under Developer & network as well as Files
  // (UI item 21), so it counts in both chips; a category with no cards (the ergonomics reminders) has no chip.
  const expected = await page.evaluate(() => {
    const chips = new Set(officekitBrowsableTools(allToolsCache).flatMap(tool => officekitToolCategories(tool)));
    return allToolsCache.reduce((n, tool) => n + officekitToolCategories(tool).filter(name => chips.has(name)).length, 0);
  });
  expect(counts.reduce((n, text) => n + Number(text), 0)).toBe(expected);
  const developer = await page.evaluate(() => allToolsCache.filter(tool => officekitToolCategories(tool).includes('Developer & network')).length);
  await expect(page.locator('[data-tool-chip="Developer & network"] .ok-chip__count')).toHaveText(String(developer));
  // The reminders are search-only and have no cards, so the category gets no chip (AC-2.3).
  await expect(page.locator('[data-tool-chip="Ergonomics"]')).toHaveCount(0);
  await page.locator('.ok-chip[data-tool-chip="Calculators"]').click();
  await expect(page.locator('[data-tool-chip="Calculators"]')).toHaveAttribute('aria-pressed', 'true');
});
