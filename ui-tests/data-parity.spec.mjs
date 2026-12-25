import { expect, test } from '@playwright/test';
import { buttonCount } from './catalogue-real.mjs';
import { copied, open, saved, startReal } from './developer-parity.mjs';

// What 1.0.190's data-converter browser tests asserted (legacy/ui-tests/data-conversion.spec.mjs and the Spreadsheet & Data
// cases of developer-live.spec.mjs), against the new window. The real local API converts unless a test says it is stubbed.
// The ledger is docs/parity/test-migration/browser-calculators-data-files.md.
const choose = async (page, file) => {
  const fc = page.waitForEvent('filechooser');
  await page.locator('#v-tool [data-dc="choose"]').click();
  await (await fc).setFiles(file);
};
const LEDGER = 'account,amount,posted_at,note\n001234,25.50,2026-10-07,coffee\n000045,0,01/02/2026,paid\n';

test('Convert: a chosen CSV becomes JSON named after it, and an account number keeps its leading zeros', async ({ page }) => {
  const { problems } = await startReal(page);
  await open(page, 'data_converter');
  await choose(page, { name: 'ledger.csv', mimeType: 'text/csv', buffer: Buffer.from(LEDGER) });
  await expect(page.locator('#dc-det')).toHaveText('CSV file');
  await expect(page.locator('#dc-prev')).toContainText('"account":"001234"');
  await expect(page.locator('#status')).toHaveText('Converted as you type');
  // The file is chosen in the work area; the bar holds Copy and Download.
  await expect(page.locator('#abar [data-dc="choose"]')).toHaveCount(0);
  expect(await buttonCount(page)).toBe(2);
  await page.locator('#b-act').click();
  await expect.poll(async () => (await saved(page)).map(s => s.name)).toEqual(['ledger.json']);
  expect(JSON.parse((await saved(page))[0].text)).toEqual([
    { account: '001234', amount: 25.5, posted_at: '2026-10-07', note: 'coffee' },
    { account: '000045', amount: 0, posted_at: '01/02/2026', note: 'paid' },
  ]);
  expect(problems).toEqual([]);
});

test('Convert: pasted CSV is noticed, shown as a table for TSV, copied and downloaded as converted.tsv', async ({ page }) => {
  await startReal(page);
  await open(page, 'data_converter');
  await page.locator('#dc-in').fill('account,amount\n001234,25.50\n000045,0\n');
  await expect(page.locator('#dc-det')).toHaveText('CSV detected');
  await expect(page.locator('#dc-prev')).toContainText('"account":"001234"');
  await expect(page.locator('#b-act')).toHaveText('Download .json');
  await page.locator('[data-dcsel="to"]').selectOption('TSV');
  await expect(page.locator('#dc-prev table')).toContainText('001234');
  await page.locator('#b-dl').click();
  await expect.poll(async () => (await copied(page))[0]).toMatch(/^account\tamount/);
  await page.locator('#b-act').click();
  await expect.poll(async () => (await saved(page)).map(s => s.name)).toEqual(['converted.tsv']);
  expect((await saved(page))[0].text).toMatch(/000045\t0/);
});

test('Convert: a chosen file takes the place of the paste box, its own format is switched off, and Paste text instead brings the box back', async ({ page }) => {
  await startReal(page);
  await open(page, 'data_converter');
  await choose(page, { name: 'people.json', mimeType: 'application/json', buffer: Buffer.from('[{"name":"Ada","year":1815}]') });
  await expect(page.locator('#dc-inpane .dc-file')).toContainText('people.json');
  await expect(page.locator('#dc-in')).toHaveCount(0);
  await expect(page.locator('[data-dcsel="to"] option', { hasText: /^JSON$/ })).toBeDisabled();
  await expect(page.locator('#dc-prev table')).toContainText('Ada');
  await page.locator('#v-tool [data-dc="paste"]').click();
  await expect(page.locator('#dc-in')).toBeVisible();
  // Malformed input, pasted or as CSV: said in the preview, nothing to copy or download, and a good paste recovers.
  await page.locator('[data-dcsel="from"]').selectOption('JSON');
  await page.locator('#dc-in').fill('[{"a":');
  await expect(page.locator('#dc-badge')).toHaveText('✕ Not converted');
  await expect(page.locator('#b-act')).toBeDisabled();
  await page.locator('[data-dcsel="from"]').selectOption('Detect');
  await page.locator('#dc-in').fill('name,amount\n"unterminated,10\n');
  await expect(page.locator('#dc-prev .errline')).toHaveText('The file or requested format cannot be converted. Check the input and try again.');
  await expect(page.locator('#b-act')).toBeDisabled();
  await expect(page.locator('#b-dl')).toBeDisabled();
  await page.locator('#dc-in').fill('name,amount\nAda,10\n');
  await expect(page.locator('#dc-prev')).toContainText('Ada');
  await expect(page.locator('#b-act')).toBeEnabled();
});

test('Convert (stubbed API): worksheet names are listed as text, never as markup, and only the chosen worksheet is asked for', async ({ page }) => {
  await startReal(page);
  let sheet = null;
  await page.route('**/api/convert/data/sheets', route => route.fulfill({ json: { sheets: ['Transactions', 'Summary', '<img onerror=1>'] } }));
  await page.route('**/api/convert/data', route => {
    sheet = (route.request().postData() || '').match(/name="sheet_name"\r\n\r\n([^\r\n]*)/)?.[1] ?? null;
    return route.fulfill({ contentType: 'application/json', body: '[{"code":"000045"}]' });
  });
  await open(page, 'data_converter');
  await choose(page, { name: 'quarterly-ledger.xlsx', mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', buffer: Buffer.from('mock xlsx payload') });
  const picker = page.locator('[data-dcsel="sheet"]');
  await expect(picker.locator('option')).toHaveText(['Transactions', 'Summary', '<img onerror=1>']);
  await expect(page.locator('#v-tool img')).toHaveCount(0);
  await picker.selectOption('Summary');
  await expect.poll(() => sheet).toBe('Summary');
  await page.locator('#b-act').click();
  await expect.poll(async () => (await saved(page)).map(s => s.name)).toEqual(['quarterly-ledger.json']);
});
