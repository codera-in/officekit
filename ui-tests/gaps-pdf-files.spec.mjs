import { expect, test } from '@playwright/test';
import { buttonCount } from './catalogue-real.mjs';
import { API, AUTH, choose, fixture, open, pdf, textPdf } from './pdf-parity-kit.mjs';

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

test('a password too long for a PDF is said under its box in bytes while it is typed, the run waits, and it is no bug to report', async ({ page }) => {
  const sent = []; page.on('request', r => { if (/\/api\/pdf\/(protect|unlock)$/.test(r.url())) sent.push(r.url()); });
  const problems = await open(page, 'pdf_protect');
  await choose(page, pdf('source.pdf', await fixture('pdf-protect-source.pdf')));
  const run = page.locator('#b-act'), line = page.locator('#tfields .pdf-plen');
  // 64 letters, well under 127 characters: 128 bytes.
  await page.locator('#f-password').fill('é'.repeat(64));
  await page.locator('#f-confirm').fill('é'.repeat(64));
  await expect(line).toHaveText('That password is too long for a PDF (127 bytes at most; this one is 128).');
  await expect(line).toHaveAttribute('role', 'status');
  await expect(run).toBeDisabled();
  await expect(page.locator('#status')).toHaveText('That password is too long for a PDF (127 bytes at most; this one is 128).');
  await expect(page.locator('#v-tool')).not.toContainText('127 characters');
  await expect(page.locator('#v-tool .ok-rb')).toHaveCount(0);
  await page.locator('#f-confirm').press('Enter');
  expect(sent).toEqual([]);
  await few(page);
  // One letter fewer fits: the line goes and the run may start.
  await page.locator('#f-password').fill('é'.repeat(63));
  await page.locator('#f-confirm').fill('é'.repeat(63));
  await expect(line).toHaveCount(0);
  await expect(run).toBeEnabled();

  // The owner password of Restrict only has the same limit.
  await page.locator('#f-mode').selectOption('Restrict only');
  await page.locator('#f-owner').fill('😀'.repeat(32));
  await page.locator('#f-ownerConfirm').fill('😀'.repeat(32));
  await expect(line).toHaveText('That password is too long for a PDF (127 bytes at most; this one is 128).');
  await expect(run).toBeDisabled();
  expect(sent).toEqual([]);
  expect(problems).toEqual([]);
});

test('Unlock says a password too long for a PDF only once it is, and waits', async ({ page, request }) => {
  const made = await request.post(`${API}/api/pdf/protect`, { headers: AUTH, multipart: { file: pdf('contract.pdf', await fixture('pdf-protect-source.pdf')), password: 'correct horse' } });
  expect(made.status()).toBe(200);
  const sent = []; page.on('request', r => { if (r.url().endsWith('/api/pdf/unlock')) sent.push(r.url()); });
  const problems = await open(page, 'pdf_unlock');
  await choose(page, pdf('contract.pdf', Buffer.from(await made.body())));
  await expect(page.locator('#pcx')).toContainText('password protected', { timeout: 30_000 });
  const password = page.locator('#f-password'), line = page.locator('#tfields .pdf-plen');
  await password.fill('incorrect password');
  await expect(line).toHaveCount(0);
  await expect(page.locator('#b-act')).toBeEnabled();
  await password.fill('😀'.repeat(32));
  await expect(line).toHaveText('That password is too long for a PDF (127 bytes at most; this one is 128).');
  await expect(page.locator('#b-act')).toBeDisabled();
  await password.press('Enter');
  expect(sent).toEqual([]);
  await expect(page.locator('#v-tool .ok-rb')).toHaveCount(0);
  await password.fill('correct horse');
  await expect(line).toHaveCount(0);
  await expect(page.locator('#b-act')).toBeEnabled();
  expect(problems).toEqual([]);
});
