import { readFile } from 'node:fs/promises';
import { expect, test } from '@playwright/test';
import { buttonCount, openApp, rec, serveCatalogue } from './catalogue-real.mjs';

// Bank Statement Extractor against the real local API (plan 2026-12-20-redesign-phase-d3b-editor-statements, Task D3b-3):
// a small statement PDF written here (text drawn in Date / Description / Debit / Credit / Balance columns, as the Python
// parser tests draw theirs) is extracted, its balance checked, and saved as CSV through /api/export/csv.
function statementPdf() {
  const cols = [40, 140, 350, 420, 490];
  const rows = [['Date', 'Description', 'Debit', 'Credit', 'Balance'], ['01/09/26', 'Opening balance', '', '', '1,000.00'],
    ['05/09/26', 'SALARY ACME LTD', '', '250.00', '1,250.00'], ['09/09/26', 'CARD PAYMENT GROCER', '40.00', '', '1,210.00'], ['12/09/26', 'MONTHLY SERVICE FEE', '10.00', '', '1,200.00']];
  const text = rows.flatMap((r, i) => r.map((c, j) => (c ? `BT /F1 9 Tf ${cols[j]} ${740 - i * 20} Td (${c}) Tj ET` : ''))).filter(Boolean).join('\n');
  const objs = ['<< /Type /Catalog /Pages 2 0 R >>', '<< /Type /Pages /Kids [4 0 R] /Count 1 >>', '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 3 0 R >> >> /Contents 5 0 R >>', `<< /Length ${text.length} >>\nstream\n${text}\nendstream`];
  let out = '%PDF-1.4\n'; const at = [];
  objs.forEach((o, i) => { at.push(out.length); out += `${i + 1} 0 obj\n${o}\nendobj\n`; });
  const xref = out.length;
  out += `xref\n0 ${objs.length + 1}\n0000000000 65535 f \n${at.map(n => `${String(n).padStart(10, '0')} 00000 n \n`).join('')}`;
  out += `trailer\n<< /Size ${objs.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return Buffer.from(out, 'latin1');
}

// The first extraction or render after the API starts can be slow in a long combined run.
test.setTimeout(90_000);

test('a generated statement PDF is extracted, balance-checked and saved as CSV', async ({ page }) => {
  await serveCatalogue(page, { tools: [rec('bank_statement', 'Bank Statement Extractor', 'Finance & Documents')] });
  const problems = await openApp(page);
  await page.locator('.ni[data-nav="tools"]').click();
  await page.locator('#v-tools .tl[data-tool="bank_statement"]').first().click();
  await page.locator('#v-tool select[data-mff="date_order"]').selectOption('Day / Month / Year');
  const fc = page.waitForEvent('filechooser');
  await page.locator('#v-tool [data-mfpick="file"]').click();
  await (await fc).setFiles({ name: 'September.pdf', mimeType: 'application/pdf', buffer: statementPdf() });
  await expect(page.locator('#v-tool .rhead b')).toHaveText('4 transactions · balance check passed', { timeout: 60_000 });
  const rows = page.locator('#v-tool table tbody tr');
  await expect(rows).toHaveCount(4);
  await expect(rows.nth(1)).toContainText('SALARY ACME LTD');
  await expect(rows.nth(1)).toContainText('250.00');
  await expect(rows.nth(3)).toContainText('Balance matched');
  expect(await buttonCount(page)).toBeLessThanOrEqual(3);
  await page.locator('#abar .btn', { hasText: 'Download' }).click();
  await page.locator('#sheet [data-stfmt="csv"]').click();
  const dl = page.waitForEvent('download');
  await page.locator('#stx-dl').click();
  const got = await dl;
  expect(got.suggestedFilename()).toBe('statement_export.csv');
  const csv = (await readFile(await got.path(), 'utf8')).replace(/^\uFEFF/, '');
  const lines = csv.trim().split(/\r?\n/);
  expect(lines).toHaveLength(5);
  expect(lines.find(l => l.includes('CARD PAYMENT GROCER'))).toMatch(/09\/09\/26.*40(\.0+)?/);
  expect(problems).toEqual([]);
});
