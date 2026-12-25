import fs from 'node:fs/promises';
import path from 'node:path';
import { expect, test } from '@playwright/test';
import { buttonCount, openApp, rec, serveCatalogue } from './catalogue-real.mjs';
import { goTool } from './go-tool.mjs';

// What 1.0.190's bank-statement browser tests asserted against the real local API (legacy/ui-tests/statement-real-api.spec.mjs),
// in the new window: a statement PDF and CSVs are read by the real extractor, rows that cannot be trusted are left out
// and shown, corrections and a column re-read are rechecked by the API, and only what was recovered is exported.
// The ledger is docs/parity/test-migration/browser-calculators-data-files.md.
test.setTimeout(90_000);
const MERGED = ['Date,Description,Debit,Credit,Balance', '20/09/26,Opening balance,,,1000.00',
  '"21/09/26 25/09/26 25/09/26 25/09/26","FOREIGN INWARD REMITTANCE TXN000000RO",,,', '26/09/26,Monthly service fee,10.00,,990.00'].join('\n');

async function start(page) {
  const posts = [];
  page.on('request', r => { if (r.method() === 'POST' && r.url().includes('/api/extract/statement')) posts.push(r.postData() || ''); });
  await serveCatalogue(page, { tools: [rec('bank_statement', 'Bank Statement Extractor', 'Finance & Documents')] });
  const problems = await openApp(page);
  await goTool(page, 'bank_statement');
  await expect(page.locator('#v-tool')).toBeVisible();
  return { posts, problems };
}
async function choose(page, file) {
  const fc = page.waitForEvent('filechooser');
  await page.locator('#v-tool [data-mfpick="file"]').click();
  await (await fc).setFiles(file);
}
const csvFile = (name, text) => ({ name, mimeType: 'text/csv', buffer: Buffer.from(text) });
const head = page => page.locator('#v-tool .rhead b');
const rows = page => page.locator('#v-tool table tbody tr');
// Download › the format › Download; answers with the saved file's name and bytes.
async function download(page, format = 'csv') {
  await page.locator('#abar .btn', { hasText: 'Download' }).click();
  const choice = page.locator(`#sheet [data-stfmt="${format}"]`);
  if (!(await choice.isVisible())) await page.locator('#sheet summary', { hasText: 'Other formats' }).click();
  await choice.click();
  const dl = page.waitForEvent('download');
  await page.locator('#stx-dl').click();
  const got = await dl;
  return { name: got.suggestedFilename(), bytes: await fs.readFile(await got.path()) };
}
const text = bytes => bytes.toString('utf8').replace(/^\uFEFF/, '');

test('a statement PDF is read by the real extractor and only the recovered transactions are exported, as CSV and both Excel formats', async ({ page }) => {
  const sourcePath = path.resolve('tests/fixtures/statements/weak-vector-raster-statement.pdf');
  const source = await fs.readFile(sourcePath);
  const { problems } = await start(page);
  await choose(page, sourcePath);
  await expect(head(page)).toHaveText('2 transactions · the balances add up', { timeout: 60_000 });
  await expect(rows(page).nth(1)).toContainText('Coffee Shop');
  await expect(rows(page).nth(1)).toContainText('25.00');
  await expect(rows(page).nth(1)).toContainText('975.00');
  await expect(page.locator('#v-tool')).toContainText('Every balance adds up');
  await expect(page.locator('#abar .btn:visible')).toHaveText(['Review & correct', 'Copy', 'Download']);
  expect(await buttonCount(page)).toBe(3);

  const csv = await download(page);
  expect(csv.name).toMatch(/ transactions\.csv$/);
  expect(text(csv.bytes)).toMatch(/2026-01-03,Coffee Shop,25(\.0+)?,,975(\.0+)?,ok/);
  expect(text(csv.bytes)).not.toContain('Opening balance Coffee Shop');
  expect(text(csv.bytes)).not.toMatch(/2026-01-02\s+2026-01-03/);
  const xlsx = await download(page, 'xlsx');
  expect(xlsx.name).toMatch(/ transactions\.xlsx$/);
  expect(xlsx.bytes.subarray(0, 4)).toEqual(Buffer.from([0x50, 0x4b, 0x03, 0x04]));
  expect(xlsx.bytes.length).toBeGreaterThan(1000);
  const xls = await download(page, 'xls');
  expect(xls.name).toMatch(/ transactions\.xls$/);
  expect(xls.bytes.subarray(0, 8)).toEqual(Buffer.from([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1]));
  expect(await fs.readFile(sourcePath)).toEqual(source);
  expect(problems).toEqual([]);
});

test('a row with several dates in one cell stays out of the transactions and the export, and can be read under Review excluded rows', async ({ page }) => {
  await start(page);
  await choose(page, csvFile('merged-dates.csv', MERGED));
  await expect(head(page)).toHaveText('2 transactions · some balances checked', { timeout: 60_000 });
  await expect(page.locator('#v-tool')).toContainText('Some rows could not be checked');
  await expect(page.locator('#v-tool')).toContainText('1 other had too little to check');
  const note = page.locator('#v-tool .rnote').filter({ hasText: 'left out' });
  await expect(note).toContainText('1 source row was left out of the transaction list');
  await page.locator('#v-tool summary', { hasText: 'Review excluded rows' }).click();
  await expect(page.locator('#v-tool')).toContainText('FOREIGN INWARD REMITTANCE TXN000000RO');
  await expect(rows(page)).toHaveCount(2);
  await expect(rows(page).nth(0)).toContainText('Opening balance');
  await expect(rows(page).nth(1)).toContainText('Monthly service fee');
  await expect(page.locator('#v-tool table')).not.toContainText('FOREIGN INWARD REMITTANCE');
  const csv = text((await download(page)).bytes);
  expect(csv).toContain('Monthly service fee');
  expect(csv).not.toContain('FOREIGN INWARD REMITTANCE');
});

test('Review & correct: an added transaction and an edited row are rechecked by the API before export', async ({ page }) => {
  const { posts } = await start(page);
  await page.locator('#v-tool select[data-mff="date_order"]').selectOption('Day / Month / Year');
  await choose(page, csvFile('statement-correction.csv', MERGED));
  await expect(head(page)).toHaveText('2 transactions · some balances checked', { timeout: 60_000 });
  expect(posts[0]).toMatch(/name="date_order"\r\n\r\nDMY/);
  await page.locator('#abar .btn', { hasText: 'Review & correct' }).click();
  const sheet = page.locator('#sheet');
  await expect(sheet.locator('h2')).toHaveText('Correct extracted transactions');
  await sheet.locator('[data-stcadd]').click();
  // The excluded source row 3 becomes a transaction of its own, between the two that were read.
  const added = sheet.locator('fieldset.mf-txn', { hasText: 'source row 3' }), fee = sheet.locator('fieldset.mf-txn', { hasText: 'source row 4' });
  await added.getByLabel('Date', { exact: true }).fill('22/09/26');
  await added.getByLabel('Description', { exact: true }).fill('Corrected remittance');
  await added.getByLabel('Debit', { exact: true }).fill('5');
  await added.getByLabel('Balance', { exact: true }).fill('995');
  await fee.getByLabel('Debit', { exact: true }).fill('5');
  const answered = page.waitForResponse(r => r.url().includes('/api/extract/statement') && r.request().method() === 'POST');
  await page.locator('#stc-apply').click();
  const result = await (await answered).json();
  expect(result.transactions.map(row => row.description)).toEqual(['Opening balance', 'Corrected remittance', 'Monthly service fee']);
  expect(result.reconciliation).toMatchObject({ status: 'verified', checked_rows: 2 });
  await expect(head(page)).toHaveText('3 transactions · the balances add up');
  await expect(page.locator('#v-tool .rnote').filter({ hasText: 'left out' })).toHaveCount(0);
  await expect(rows(page).nth(1)).toContainText('Corrected remittance');
  await expect(rows(page).nth(2)).toContainText('Monthly service fee');
  const csv = text((await download(page)).bytes);
  expect(csv).toContain('Corrected remittance');
  expect(csv).toContain('Monthly service fee');
  expect(csv).not.toContain('FOREIGN INWARD REMITTANCE');
});

test('Review & correct: a source row left unresolved stays excluded after the recheck', async ({ page }) => {
  await start(page);
  await choose(page, csvFile('unresolved-correction.csv', MERGED.replace('"21/09/26 25/09/26 25/09/26 25/09/26","FOREIGN INWARD REMITTANCE TXN000000RO"', '"21/09/26 25/09/26","Possible combined activity"')));
  await expect(head(page)).toHaveText('2 transactions · some balances checked', { timeout: 60_000 });
  await page.locator('#abar .btn', { hasText: 'Review & correct' }).click();
  await expect(page.locator('#stc-unres')).toHaveText('1 source row still unresolved');
  await page.locator('#stc-apply').click();
  await expect(page.locator('#sheet')).not.toHaveClass(/on/);
  await expect(head(page)).toHaveText('2 transactions · some balances checked');
  await page.locator('#v-tool summary', { hasText: 'Review excluded rows' }).click();
  await expect(page.locator('#v-tool')).toContainText('Possible combined activity');
  await expect(page.locator('#v-tool table')).not.toContainText('Possible combined activity');
});

test('Map source columns: choosing another Date column re-reads the original file and the export follows the new columns', async ({ page }) => {
  const source = ['Value Date,Transaction Date,Narration,Reference,Debit,Credit,Closing Balance', '26/09/26,25/09/26,Coffee shop,REF-1,10.00,,990.00', '27/09/26,26/09/26,Salary,REF-2,,20.00,1010.00'].join('\n');
  const { posts } = await start(page);
  await choose(page, csvFile('ambiguous-date-columns.csv', source));
  await expect(rows(page)).toHaveCount(2, { timeout: 60_000 });
  await expect(rows(page).nth(0).locator('td').nth(1)).toHaveText('26/09/26');
  await expect(head(page)).toContainText('some balances checked');
  await page.locator('#abar .btn', { hasText: 'Review & correct' }).click();
  await page.locator('#stc-map summary').click();
  await page.locator('#stc-map-date').selectOption('1');
  await page.locator('#stc-reread').click();
  await expect(page.locator('#v-tool')).toContainText('Column mapping updated.', { timeout: 30_000 });
  await expect(rows(page)).toHaveCount(2);
  await expect(rows(page).nth(0).locator('td').nth(1)).toHaveText('25/09/26');
  await expect(rows(page).nth(0).locator('td').nth(2)).toContainText('Coffee shop');
  await expect(rows(page).nth(0).locator('td').nth(3)).toHaveText('10.00');
  await expect(rows(page).nth(1).locator('td').nth(1)).toHaveText('26/09/26');
  // The re-read is a second extraction of the chosen file, with the new mapping.
  expect(posts).toHaveLength(2);
  expect(JSON.parse(posts[1].match(/name="column_mapping"\r\n\r\n([^\r]+)/)[1])).toEqual({ date: 1, desc: 2, debit: 4, credit: 5, amount: null, balance: 6 });
  const csv = text((await download(page)).bytes);
  expect(csv).toMatch(/25\/09\/26,Coffee shop,10(\.0+)?,,990(\.0+)?,unverified/);
  expect(csv).toMatch(/26\/09\/26,Salary,,20(\.0+)?,1010(\.0+)?,ok/);
});

test('Number format and Date order decide how one file is read; on Automatic an amount that could be read two ways is left unread', async ({ page }) => {
  const source = ['Date,Description,Debit,Credit,Balance', '02/04/2026,Opening balance,,,10000.00', '03/04/2026,Regional purchase,"1,234",,8766.00'].join('\n');
  await start(page);
  const v = page.locator('#v-tool');
  await v.locator('select[data-mff="number_locale"]').selectOption('United States · 1,234.56');
  await v.locator('select[data-mff="date_order"]').selectOption('Day / Month / Year');
  await choose(page, csvFile('locale-check.csv', source));
  await expect(head(page)).toHaveText('2 transactions · the balances add up', { timeout: 60_000 });
  await expect(v.locator('table')).toContainText('2026-04-03');
  await expect(v.locator('table')).toContainText('1234.00');
  await v.locator('select[data-mff="number_locale"]').selectOption('Automatic');
  await v.locator('select[data-mff="date_order"]').selectOption('Automatic');
  await v.locator('.rhead [data-mfpick], .rhead a').first().click(); // Choose another statement
  await choose(page, csvFile('locale-check.csv', source));
  await expect(head(page)).toContainText('2 transactions', { timeout: 60_000 });
  await expect(head(page)).not.toContainText('the balances add up');
  await expect(v.locator('table')).toContainText('03/04/2026');
  await expect(v.locator('table')).toContainText('Amount not detected');
});

test('(stubbed API) a long date and description are cut short with a way to read them whole, and the export gets the complete values as numbers', async ({ page }) => {
  const LONG = 'FOREIGNINNRPACBINW-TXN000000RO-ORBITX NETWORKGROUPPTELTD-SKYDO NEFTDR-UTIB0004034-JENNIFER ANDERSSON-NETBANK,MUM-HDFC01283153909-BB00N000001 12000000000003 50100000000001-TPT-HDFCAAAA0000001-MARY JANE SMITH 50100000000002-TPT-HDFCBBBB0000002-JOHNPAULDAWSON';
  const DATA = {
    transactions: [{ id: 1, date: 'Tuesday, 21 September 2026 (as printed)', description: LONG, debit: 250.5, credit: null, balance: 12500, status: 'unverified', raw: ['21/09/26', LONG, '250.50', '', '12,500.00'] }],
    reconciliation: { status: 'unverified', valid: null, checked_rows: 0, unverified_rows: 1, discrepancies_count: 0 },
    headers: ['Date', 'Description', 'Debit', 'Credit', 'Balance'], column_mapping: { date: 0, desc: 1, debit: 2, credit: 3, balance: 4 },
    raw_rows: [['Date', 'Description', 'Debit', 'Credit', 'Balance'], ['21/09/26', LONG, '250.50', '', '12,500.00']], excluded_rows: [],
  };
  const exports = [];
  const { problems } = await start(page);
  await page.route('**/api/extract/statement', route => route.fulfill({ json: DATA }));
  await page.route('**/api/export/csv', route => { exports.push(route.request().postDataJSON()); return route.fulfill({ contentType: 'text/csv', body: 'Date,Description\r\n' }); });
  await choose(page, { name: 'Long.pdf', mimeType: 'application/pdf', buffer: Buffer.from('%PDF-1.4 statement') });
  await expect(head(page)).toContainText('1 transaction');
  const v = page.locator('#v-tool'), row = rows(page).first();
  // With no balance to check any row against, the page says so once above the table instead of on every row.
  await expect(head(page)).toHaveText('1 transaction · balances not checked');
  await expect(v).toContainText('Read these rows against your statement');
  await expect(row).toContainText('250.50');
  await expect(row).not.toContainText('$');
  await expect(v).toContainText('Amounts are as printed, without a currency.');
  await expect(page.locator('#abar .btn:visible')).toHaveText(['Review & correct', 'Copy', 'Download']);
  expect(await buttonCount(page)).toBe(3);
  // Cut short: the row stays a few lines high until its text is asked for.
  expect((await row.boundingBox()).height).toBeLessThan(150);
  const date = row.locator('details.stx-cell').nth(0), description = row.locator('details.stx-cell').nth(1);
  await date.locator('summary').click();
  await expect(date).toHaveAttribute('open', '');
  await expect(row.getByLabel('Full extracted date')).toHaveText('Tuesday, 21 September 2026 (as printed)');
  await date.locator('summary').click();
  await expect(date).not.toHaveAttribute('open', '');
  await row.getByText('Show full description', { exact: true }).click();
  await expect(row.getByLabel('Full extracted description')).toContainText('JOHNPAULDAWSON');
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await page.locator('#abar .btn', { hasText: 'Download' }).click();
  await page.locator('#sheet [data-stfmt="csv"]').click();
  const dl = page.waitForEvent('download');
  await page.locator('#stx-dl').click();
  await dl;
  expect(exports).toHaveLength(1);
  expect(exports[0].transactions[0]).toMatchObject({ description: LONG, debit: 250.5, balance: 12500, status: 'unverified' });
  expect(problems).toEqual([]);
});
