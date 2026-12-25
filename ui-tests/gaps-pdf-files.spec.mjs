import { expect, test } from '@playwright/test';
import { buttonCount } from './catalogue-real.mjs';
import { choose, fixture, open, pdf, textPdf } from './pdf-parity-kit.mjs';

// The gaps recorded for PDF, files and data while the 1.0.190 specs were migrated (docs/parity/test-migration/
// node-pdf-files-data.md, browser-calculators-data-files.md and browser-pdf-images-screenshots.md, "Gaps"), closed:
// the shipped page on the real local API, with one answer replaced where a failure is needed.
test.setTimeout(90_000);
const few = async page => expect(await buttonCount(page)).toBeLessThanOrEqual(3);
const answer = (page, path, status, detail) => page.route(`**${path}`, route => route.fulfill({ status, json: { detail } }));

test('a PDF tool that fails: a failure of the app offers Report bug, a file the app refuses does not', async ({ page }) => {
  const problems = await open(page, 'pdf_text_extract');
  await choose(page, pdf('notes.pdf', textPdf([['One']])));
  await answer(page, '/api/pdf/text', 500, 'PDF processing failed.');
  await page.locator('#b-act').click();
  const line = page.locator('#tresult .errline');
  await expect(line).toContainText('PDF processing failed.');
  await expect(line).toHaveAttribute('role', 'alert');
  await expect(line.locator('a.ok-rb')).toHaveText('Report bug');
  await few(page);
  // The link opens Help & feedback with what failed.
  await line.locator('a.ok-rb').click();
  await expect(page.locator('#sheet.on')).toContainText('PDF processing failed.');
  await page.keyboard.press('Escape');
  await expect(page.locator('#sheet.on')).toHaveCount(0);

  await page.unroute('**/api/pdf/text');
  await answer(page, '/api/pdf/text', 422, 'The PDF could not be read. Choose another PDF.');
  await page.locator('#b-act').click();
  await expect(line).toContainText('The PDF could not be read. Choose another PDF.');
  await expect(line).toHaveAttribute('role', 'status');
  await expect(page.locator('#v-tool .ok-rb')).toHaveCount(0);
  expect(problems).toEqual([]);
});

test('Delete pages that fails: a failure of the app opens the popup with Report bug, a refused file stays a line', async ({ page }) => {
  const problems = await open(page, 'pdf_delete_pages');
  await choose(page, pdf('two.pdf', textPdf([['One'], ['Two']])));
  await page.locator('#pb-1').click();
  await expect(page.locator('#b-act')).toHaveText('Delete 1 page');
  await answer(page, '/api/pdf/pages/delete', 422, 'The PDF could not be read. Choose another PDF.');
  await page.locator('#b-act').click();
  await expect(page.locator('#status')).toHaveText('The PDF could not be read. Choose another PDF.');
  await expect(page.locator('#sheet.on')).toHaveCount(0);

  await page.unroute('**/api/pdf/pages/delete');
  await answer(page, '/api/pdf/pages/delete', 500, 'PDF processing failed.');
  await page.locator('#b-act').click();
  const sheet = page.locator('#sheet.on');
  await expect(sheet.locator('[data-ok-operr]')).toHaveText('This operation didn’t finish');
  await expect(sheet).toContainText('PDF processing failed.');
  await expect(sheet.locator('[data-ok-bug]')).toHaveText('Report bug');
  await few(page);
  expect(problems).toEqual([]);
});
