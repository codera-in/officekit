import { readFile } from 'node:fs/promises';
import { expect, test } from '@playwright/test';
import { openApp, rec, serveCatalogue } from './catalogue-real.mjs';

// Activity, History and Home against the real local API (plan 2026-12-20-redesign-phase-e-activity-history, Task E-5):
// a PDF merge and a saved Loan EMI result appear on all three; Reuse inputs refills the calculator; a saved result
// exports through the API's /api/export/result.
const TOOLS = [rec('pdf_merge', 'Merge PDFs', 'PDF & Documents'), rec('loan_emi', 'Loan EMI', 'Calculators')];

function makePdf(pages) {
  const objs = ['<< /Type /Catalog /Pages 2 0 R >>', `<< /Type /Pages /Kids [${Array.from({ length: pages }, (_, i) => `${4 + i * 2} 0 R`).join(' ')}] /Count ${pages} >>`,
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>'];
  for (let i = 0; i < pages; i++) {
    const text = `BT /F1 24 Tf 72 720 Td (Page ${i + 1}) Tj ET`;
    objs.push(`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 3 0 R >> >> /Contents ${5 + i * 2} 0 R >>`,
      `<< /Length ${text.length} >>\nstream\n${text}\nendstream`);
  }
  let out = '%PDF-1.4\n'; const at = [];
  objs.forEach((o, i) => { at.push(out.length); out += `${i + 1} 0 obj\n${o}\nendobj\n`; });
  const xref = out.length;
  out += `xref\n0 ${objs.length + 1}\n0000000000 65535 f \n${at.map(n => `${String(n).padStart(10, '0')} 00000 n \n`).join('')}`;
  out += `trailer\n<< /Size ${objs.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return Buffer.from(out, 'latin1');
}
const pdf = (name, pages) => ({ name, mimeType: 'application/pdf', buffer: makePdf(pages) });
const openTool = async (page, id) => {
  await page.locator('.ni[data-nav="tools"]').click();
  await page.locator(`#v-tools .tl[data-tool="${id}"]`).first().click();
  await expect(page.locator('#v-tool')).toBeVisible();
};
const download = async (page, click) => { const d = page.waitForEvent('download'); await click(); const got = await d; return { name: got.suggestedFilename(), text: await readFile(await got.path(), 'utf8') }; };

test('a PDF merge and a saved Loan EMI result show on Activity, History and Home; Reuse and Export work', async ({ page }) => {
  await serveCatalogue(page, { tools: TOOLS });
  const problems = await openApp(page);

  // A real merge.
  await openTool(page, 'pdf_merge');
  const fc = page.waitForEvent('filechooser');
  await page.locator('#v-tool [data-tact="choose"]').first().click();
  await (await fc).setFiles([pdf('first.pdf', 2), pdf('second.pdf', 3)]);
  await page.locator('#b-act').click();
  await expect(page.locator('#tresult .rhead b')).toHaveText('first_merged.pdf', { timeout: 30_000 });

  // A real Loan EMI answer, saved.
  await openTool(page, 'loan_emi');
  await page.locator('#f-principal').fill('250000');
  await page.locator('#f-rate').fill('8.5');
  await page.locator('#f-years').fill('20');
  await expect(page.locator('#tresult [data-pcsave]')).toBeVisible({ timeout: 15_000 });
  await expect(page.locator('#tresult')).toContainText('240 payments');
  await page.locator('#tresult [data-pcsave]').click();

  // Activity: the merge is a recent result.
  await page.locator('.ni[data-nav="activity"]').click();
  const card = page.locator('#v-activity .ok-task').first();
  await expect(card).toContainText('Merge PDFs');
  await expect(card).toContainText('Complete');
  await expect(card).toContainText('first_merged.pdf');

  // History: the saved result, exactly as saved.
  await page.locator('.ni[data-nav="history"]').click();
  const recs = page.locator('#v-history .ok-hrec');
  await expect(recs).toHaveCount(1);
  await expect(recs.first()).toContainText('Loan EMI calculation');
  await recs.first().click();
  await expect(page.locator('#v-history .ok-hdet')).toContainText('$250,000.00');
  await expect(page.locator('#v-history .ok-hdet')).toContainText('Showing 50 of 240 rows.');

  // Export: JSON and CSV from the API, every schedule row kept.
  for (const [format, ext] of [['json', 'json'], ['csv', 'csv']]) {
    await page.locator('.abar .btn', { hasText: /^Download$/ }).click();
    await page.locator('#ok-xf').selectOption(format);
    const out = await download(page, () => page.locator('[data-ok-xgo]').click());
    expect(out.name).toBe(`calculator.loan-emi-result.${ext}`);
    if (format === 'json') {
      const doc = JSON.parse(out.text);
      expect(JSON.stringify(doc)).toContain('Loan EMI calculation');
      expect(JSON.stringify(doc)).toContain('250000');
    } else {
      expect(out.text).toContain('250000');
      expect(out.text.split('\n').length).toBeGreaterThan(240);
    }
  }

  // Home: the same run and saved result.
  await page.locator('.ni[data-nav="start"]').click();
  const pick = page.locator('#home-pick');
  await expect(pick.locator('.hp-row')).toHaveCount(2);
  await expect(pick).toContainText('first_merged.pdf');
  await expect(pick).toContainText('Loan EMI calculation');

  // Reuse inputs: the calculator gets the saved inputs back and works them out afresh.
  await openTool(page, 'loan_emi');
  await page.locator('#f-principal').fill('1000');
  await page.locator('.ni[data-nav="history"]').click();
  await page.locator('#v-history .ok-hrec [data-ok-h="reuse"]').click();
  await expect(page.locator('#f-principal')).toHaveValue('250000');
  await expect(page.locator('#f-rate')).toHaveValue('8.5');
  await expect(page.locator('#f-years')).toHaveValue('20');
  await expect(page.locator('#tresult')).toContainText('240 payments', { timeout: 15_000 });
  expect(problems).toEqual([]);
});
