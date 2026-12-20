// Ready, working and done for the PDF and image tools through the one shared result component
// (assets/officekit-result-state.js; approved mock design/mocks/unlock-pdf-result.html, 2026-12-04).
// Every state asserts the button limit: at most 3 counted buttons and never two primary buttons.
import { test, expect } from '@playwright/test';
import fs from 'node:fs/promises';
import path from 'node:path';
import { routeAuthenticatedApi, waitForAppReady } from './authenticated-app.mjs';

const OK_API = `http://127.0.0.1:${process.env.OFFICEKIT_UI_TEST_API_PORT || '19873'}`;
const SHOTS = process.env.OFFICEKIT_ITEM8_SHOTS || '';
const sourcePdf = () => fs.readFile(new URL('../tests/fixtures/pdf-protect-source.pdf', import.meta.url));

// A one-page PDF with selectable text (same generator as pdf-text-extraction.spec.mjs).
function makePdf(pages) {
  const objects = ['<< /Type /Catalog /Pages 2 0 R >>', `<< /Type /Pages /Kids [${pages.map((_, i) => `${3 + i * 2} 0 R`).join(' ')}] /Count ${pages.length} >>`];
  for (let index = 0; index < pages.length; index += 1) {
    const pageObject = 3 + index * 2;
    const streamObject = pageObject + 1;
    const textCommands = pages[index].map((text, line) => `BT /F1 12 Tf 1 0 0 1 40 ${740 - line * 18} Tm (${text.replaceAll('\\', '\\\\').replaceAll('(', '\\(').replaceAll(')', '\\)')}) Tj ET`).join('\n');
    objects.push(`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 450 780] /Resources << /Font << /F1 ${3 + pages.length * 2} 0 R >> >> /Contents ${streamObject} 0 R >>`);
    objects.push(`<< /Length ${Buffer.byteLength(textCommands, 'ascii')} >>\nstream\n${textCommands}\nendstream`);
  }
  objects.push('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>');
  const chunks = [Buffer.from('%PDF-1.4\n', 'ascii')];
  const offsets = [0];
  let length = chunks[0].length;
  for (let index = 0; index < objects.length; index += 1) {
    offsets.push(length);
    const chunk = Buffer.from(`${index + 1} 0 obj\n${objects[index]}\nendobj\n`, 'ascii');
    chunks.push(chunk);
    length += chunk.length;
  }
  const xrefOffset = length;
  const xref = [`xref\n0 ${objects.length + 1}\n`, '0000000000 65535 f \n'];
  for (const offset of offsets.slice(1)) xref.push(`${String(offset).padStart(10, '0')} 00000 n \n`);
  xref.push(`trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xrefOffset}\n%%EOF\n`);
  chunks.push(Buffer.from(xref.join(''), 'ascii'));
  return Buffer.concat(chunks);
}

async function shot(page, name) {
  if (!SHOTS) return;
  await fs.mkdir(SHOTS, { recursive: true });
  await page.screenshot({ path: path.join(SHOTS, `${name}.png`) });
}

// Counted buttons (AGENTS.md Button Limit): text links, toggles, tabs and per-row actions are not counted.
async function countedButtons(page, scopes) {
  return page.evaluate(selectors => {
    const seen = new Set();
    for (const scope of selectors) for (const root of document.querySelectorAll(scope)) for (const button of root.querySelectorAll('button, a.btn')) {
      if (button.matches('.ok-text-link, [aria-pressed], [role="tab"], .ok-row-action, .link') || button.closest('details:not([open]) > :not(summary)')) continue;
      if (!button.getClientRects().length || getComputedStyle(button).visibility === 'hidden') continue;
      seen.add(button);
    }
    const shown = [...seen];
    return { labels: shown.map(button => button.textContent.trim().replace(/\s+/g, ' ')), primary: shown.filter(button => button.matches('.btn-primary, .ok-btn-primary')).length };
  }, scopes);
}
const PDF_SCOPES = ['#pdf-workbench-panel', '#officekit-tool-actions'];

async function protectedCopy(page, password) {
  const response = await page.request.post(`${OK_API}/api/pdf/protect`, {
    headers: { authorization: `Bearer ${process.env.OFFICEKIT_UI_TEST_TOKEN}` },
    multipart: { file: { name: 'contract.pdf', mimeType: 'application/pdf', buffer: await sourcePdf() }, password },
  });
  expect(response.status()).toBe(200);
  return Buffer.from(await response.body());
}

test.describe('PDF workbench', () => {
  test.beforeEach(async ({ page }) => {
    await routeAuthenticatedApi(page);
    await page.goto('/'); await waitForAppReady(page);
  });

  test('Unlock PDF: ready, working, wrong password and done, each within the button limit', async ({ page }) => {
    const locked = await protectedCopy(page, 'correct horse');
    await page.evaluate(() => openPdfTool('unlock', false));
    await page.locator('#pdf-workbench-file-input').setInputFiles({ name: 'contract.pdf', mimeType: 'application/pdf', buffer: locked });

    // Ready: the drop zone shrinks to a file row with Change; one plain help line; the byte limit stays hidden.
    await expect(page.locator('#pdf-workbench-files')).toContainText('password protected');
    await expect(page.locator('#pdf-workbench-dropzone')).toBeHidden();
    await expect(page.locator('.ok-pdf-change')).toHaveText('Change');
    await expect(page.locator('#pdf-unlock-password-help')).toHaveText('The password you use to open it. OfficeKit never guesses passwords.');
    await expect(page.locator('#pdf-unlock-password-count')).toHaveText('');
    await expect(page.locator('#pdf-workbench-preview')).toBeHidden();
    // The unrelated CSV footer note is gone and "never guesses" appears once.
    const panelText = await page.locator('#pdf-workbench-panel').evaluate(node => node.innerText);
    expect(panelText).not.toMatch(/CSV/);
    expect((panelText.match(/never guesses/g) || []).length).toBe(1);
    const password = page.getByLabel('Password for this PDF', { exact: true });
    await expect(password).toBeFocused();
    await password.fill('wrong guess');
    let ready = await countedButtons(page, PDF_SCOPES);
    expect(ready.labels).toEqual(['Unlock PDF']);
    expect(ready.primary).toBeLessThanOrEqual(1);
    await shot(page, 'unlock-1-ready');

    // Wrong password: inline red error, "Nothing was saved", no dialog, the field keeps focus for another try.
    await password.press('Enter');
    await expect(page.locator('#pdf-unlock-error')).toHaveText('That password didn’t open this PDF. Check caps lock and try again.');
    await expect(password).toHaveAttribute('aria-invalid', 'true');
    await expect(page.locator('#pdf-workbench-status')).toHaveText('Nothing was saved');
    await expect(page.locator('#ok-error-dialog[open]')).toHaveCount(0);
    await expect(page.locator('#pdf-result')).toBeHidden();
    expect((await countedButtons(page, PDF_SCOPES)).labels).toEqual(['Unlock PDF']);
    await shot(page, 'unlock-4-wrong-password');
    await password.fill('correct horse');
    await expect(page.locator('#pdf-unlock-error')).toBeHidden();

    // Working: the button shows a spinner and a progress label and cannot be pressed twice.
    let release;
    const held = new Promise(resolve => { release = resolve; });
    await page.route('**/api/pdf/unlock', async route => { await held; await route.fallback(); });
    await password.press('Enter');
    const run = page.locator('#pdf-workbench-run');
    await expect(run).toBeDisabled();
    await expect(run).toHaveText('Unlocking…');
    await expect(run.locator('.ok-result-spinner')).toHaveCount(1);
    await expect(run).toHaveAttribute('aria-busy', 'true');
    ready = await countedButtons(page, PDF_SCOPES);
    expect(ready.labels).toEqual(['Unlocking…']);
    await shot(page, 'unlock-2-working');
    release();

    // Done: an announced green card, the original unchanged, Do another as a link; the bar holds only Download PDF.
    const card = page.locator('#pdf-result .ok-result-done');
    await expect(card).toHaveAttribute('role', 'status');
    await expect(card.locator('.ok-result-done__headline')).toHaveText('PDF unlocked');
    await expect(card).toContainText('Your original is unchanged.');
    await expect(card.locator('.ok-result-file__name')).toHaveText('contract_unlocked.pdf');
    await expect(page.locator('#pdf-result .ok-result-again__link')).toHaveText('Unlock another PDF');
    await expect(run).toBeHidden();
    // The password is cleared on success, and the form is out of view behind the card.
    await expect(page.locator('#pdf-known-password')).toHaveValue('');
    await expect(page.locator('#pdf-known-password')).toBeHidden();
    const done = await countedButtons(page, PDF_SCOPES);
    expect(done.labels).toEqual(['Download PDF']);
    await expect(page.locator('#pdf-workbench-status')).toHaveText('✓ Unlocked');
    await shot(page, 'unlock-3-done');
    if (SHOTS) {
      await page.evaluate(() => document.documentElement.setAttribute('data-theme', 'dark'));
      await shot(page, 'unlock-3-done-dark');
      await page.evaluate(() => document.documentElement.removeAttribute('data-theme'));
    }
    const download = page.waitForEvent('download');
    await page.getByRole('button', { name: 'Download PDF' }).click();
    expect((await download).suggestedFilename()).toBe('contract_unlocked.pdf');

    // Do another returns to ready with the drop zone back.
    await page.locator('#pdf-result .ok-result-again__link').click();
    await expect(page.locator('#pdf-result')).toBeHidden();
    await expect(page.locator('#pdf-workbench-dropzone')).toBeVisible();
  });

  test('Unlock PDF on a PDF that opens without a password says there is nothing to unlock, with 0 buttons', async ({ page }) => {
    await page.evaluate(() => openPdfTool('unlock', false));
    await page.locator('#pdf-workbench-file-input').setInputFiles({ name: 'plain.pdf', mimeType: 'application/pdf', buffer: await sourcePdf() });
    await expect(page.locator('#pdf-unlock-nothing')).toContainText('nothing to unlock');
    await expect(page.locator('#pdf-workbench-files')).toContainText('not password protected');
    await expect(page.locator('#pdf-known-password')).toHaveCount(0);
    await expect(page.locator('#pdf-workbench-run')).toBeHidden();
    expect((await countedButtons(page, PDF_SCOPES)).labels).toEqual([]);
    await shot(page, 'unlock-5-nothing-to-unlock');
    await page.locator('#pdf-unlock-nothing').getByRole('button', { name: 'Protect it instead' }).click();
    await expect(page.locator('#pdf-task-title')).toHaveText('Protect PDF');
  });

  test('Extract text shows the text in the done card with Copy text and Download .txt', async ({ page }) => {
    await page.evaluate(() => openPdfTool('text', false));
    await page.locator('#pdf-workbench-file-input').setInputFiles({ name: 'report.pdf', mimeType: 'application/pdf', buffer: makePdf([['Quarterly report', 'Revenue grew in every region.']]) });
    await expect(page.locator('#pdf-workbench-run')).toBeEnabled();
    expect((await countedButtons(page, PDF_SCOPES)).labels).toEqual(['Extract text']);
    await page.locator('#pdf-workbench-run').click();
    await expect(page.locator('#pdf-result .ok-result-done__headline')).toHaveText('Text extracted');
    await expect(page.locator('#pdf-text-preview')).toBeVisible();
    await expect(page.locator('#pdf-text-preview')).toContainText('Revenue grew in every region.');
    await expect(page.locator('#pdf-workbench-run')).toBeHidden();
    const done = await countedButtons(page, PDF_SCOPES);
    expect(done.labels).toEqual(['Copy text', 'Download .txt']);
    expect(done.primary).toBeLessThanOrEqual(1);
    await shot(page, 'text-done');
  });

  test('a slice tool (Delete pages) ends on the same done card with Download PDF only', async ({ page }) => {
    await page.evaluate(() => openPdfTool('delete-pages', false));
    const pdf = await fs.readFile(new URL('../tests/fixtures/pdf-page-management-source.pdf', import.meta.url));
    await page.locator('#pdf-workbench-file-input').setInputFiles({ name: 'pages.pdf', mimeType: 'application/pdf', buffer: pdf });
    await page.getByRole('button', { name: 'Delete this page' }).first().click();
    await expect(page.locator('#pdf-workbench-run')).toBeEnabled();
    await page.locator('#pdf-workbench-run').click();
    await expect(page.locator('#pdf-result .ok-result-done__headline')).toHaveText(/Pages? deleted/);
    await expect(page.locator('#pdf-result')).toContainText('Your original is unchanged.');
    expect((await countedButtons(page, PDF_SCOPES)).labels).toEqual(['Download PDF']);
  });
});

test('Media Toolkit batch: the headline counts successes and saving, a failed file keeps its reason, Download saves only what worked', async ({ page }) => {
  const selectionId = '53535353-5353-4353-8353-535353535353', jobId = '57575757-5757-4757-8757-575757575757';
  const files = ['beach.jpg', 'dinner.jpg', 'scan.heic'].map((name, index) => ({ id: `5454545${index}-5454-4454-8454-545454545454`, name, size_bytes: 4_000_000 }));
  await routeAuthenticatedApi(page);
  await page.addInitScript(({ selectionId }) => {
    window.__TAURI__ = { core: { invoke: async command => (command === 'file_selection_open' ? { id: selectionId } : null) }, event: { listen: async () => () => {} } };
  }, { selectionId });
  await page.route('**/api/media-capabilities', route => route.fulfill({ json: { version: 1, maxInputBytes: 67108864, maxBatchItems: 30, media: [
    { id: 'image', label: 'Images', operations: [{ id: 'image-optimize', label: 'image-optimize', available: true, formats: ['jpeg', 'webp'], reason: null }] },
  ] } }));
  await page.route(`**/api/file-selections/${selectionId}`, route => route.fulfill({ json: { id: selectionId, access: 'read', hasMore: false, files } }));
  await page.route('**/api/media-pipelines', route => route.fulfill({ json: [] }));
  await page.route('**/api/media-operation-defaults', route => route.fulfill({ json: {} }));
  await page.route('**/api/media-folder-watches', route => route.fulfill({ json: [] }));
  await page.route('**/api/media-jobs', route => route.fulfill({ status: 202, json: { id: jobId } }));
  await page.route(`**/api/media-jobs/${jobId}`, route => route.fulfill({ json: { id: jobId, state: 'partial', progress: 3, total: 3, phase: 'Complete', items: [
    { fileId: files[0].id, name: 'beach.jpg', state: 'ready', artifactId: '56565656-5656-4656-8656-565656565650', outputName: 'beach_prepared.jpg', inputBytes: 4_000_000, outputBytes: 1_000_000, attributes: {} },
    { fileId: files[1].id, name: 'dinner.jpg', state: 'ready', artifactId: '56565656-5656-4656-8656-565656565651', outputName: 'dinner_prepared.jpg', inputBytes: 4_000_000, outputBytes: 1_000_000, attributes: {} },
    { fileId: files[2].id, name: 'scan.heic', state: 'failed', errorCode: 'invalid_media' },
  ] } }));
  await page.goto('/'); await waitForAppReady(page);
  expect(await page.evaluate(() => selectSearchTool('media_toolkit'))).toBe(true);
  await page.locator('#media-toolkit-select').click();
  await expect(page.locator('#media-toolkit-file-list')).toContainText('scan.heic');
  await page.locator('#media-toolkit-run').click();

  const result = page.locator('#media-toolkit-result');
  await expect(result.locator('.ok-result-done__headline')).toHaveText('2 of 3 images compressed');
  await expect(result.locator('.ok-result-done__detail')).toContainText('7.6 MB → 1.9 MB, 75% smaller.');
  await expect(result.locator('.ok-result-done__detail')).toContainText('Your originals are unchanged.');
  await expect(result.locator('.ok-result-row')).toHaveCount(3);
  const failed = result.locator('.ok-result-row[data-ok="false"]');
  await expect(failed).toContainText('scan.heic');
  await expect(failed).toContainText('This file isn’t a supported or readable format.');
  await expect(failed.getByRole('button', { name: 'Try this file again' })).toBeVisible();
  await expect(page.locator('#ok-error-dialog[open]')).toHaveCount(0);
  const bar = await countedButtons(page, ['#media-toolkit-action-dock']);
  expect(bar.labels).toEqual(['Download 2 images']);
  expect(bar.primary).toBe(1);
  await expect(page.locator('#media-toolkit-run')).toBeHidden();
  await expect(page.locator('#media-toolkit-reset')).toBeHidden();
  await shot(page, 'media-batch-done');
});
