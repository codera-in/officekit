import { goTool } from './go-tool.mjs';
import { expect, test } from '@playwright/test';
import { buttonCount, openApp, rec, serveCatalogue } from './catalogue-real.mjs';

// The engine starts when a tool needs it (docs/PRD.md ODS-3, ODS-4, ODS-8), in the app's own window: the API client in
// its Tauri form, with an engine whose state and answers the test holds.
const TOOLS = [rec('batch_rename', 'Rename files', 'File Utilities'), rec('loan_emi', 'Loan EMI', 'Calculators'), rec('pdf_editor', 'Edit PDF', 'PDF & Documents'), rec('clipboard_manager', 'Clipboard', 'Developer & network')];
const FAILED = { status: 503, json: { error: { code: 'backend_unavailable' } } };
const RESTARTED = { status: 502, json: { error: { code: 'backend_restarted' } } };

async function start(page, id) {
  await page.addInitScript(() => {
    Object.assign(window, { __calls: [], __engine: 'stopped' });
    window.__TAURI_INTERNALS__ = {};
    window.__TAURI__ = {
      core: { invoke: async cmd => {
        window.__calls.push(cmd);
        if (cmd === 'officekit_api_token') return 't'.repeat(40);
        if (cmd === 'officekit_api_origin') return location.origin;
        if (cmd === 'license_state') return 'active';
        if (cmd === 'license_status') return { device_slots_used: 1, device_slots_allowed: 3 };
        if (cmd === 'file_intake_pending') return [];
        if (cmd === 'backend_state') return { state: 'stopped' };
        if (cmd === 'backend_prewarm') { window.__emit?.('starting'); return null; }
        if (cmd === 'file_selection_open') return { id: 's1', displayNames: ['Downloads'], access: 'read-write' };
        return null;
      } },
      event: { listen: async (name, run) => { if (name === 'backend-state') window.__emit = state => run({ payload: { state } }); return () => {}; } },
    };
  });
  await serveCatalogue(page, { tools: TOOLS });
  let answer; const engine = new Promise(r => { answer = r; });
  const problems = await openApp(page);
  await page.route('**/api/file-jobs**', async route => {
    const first = await engine; if (first) return route.fulfill(first);
    const url = route.request().url();
    return route.fulfill({ json: /results/.test(url) ? { files: [], fine: ['a.pdf'], fineCount: 1, nothing: 0, skipped: {}, model: 'available', stopped: false, read: 1 } : { id: 'j1', state: 'ready' } });
  });
  if (id) await goTool(page, id);
  return { problems, answer: async (first, state = first ? 'failed' : 'ready') => { await page.evaluate(s => window.__emit(s), state); answer(first); } };
}
const prewarmed = page => page.evaluate(() => window.__calls.includes('backend_prewarm'));
const sheet = page => page.locator('#sheet.on');

test('opening a tool that uses the engine starts it; the app and a tool it answers itself do not', async ({ page }) => {
  await start(page);
  await page.waitForTimeout(300);
  await page.locator('.tbar [data-nav="settings"]').click(); await page.locator('.tbar [data-nav="activity"]').click();
  await goTool(page, 'clipboard_manager');
  expect(await prewarmed(page)).toBe(false);
  await goTool(page, 'batch_rename');
  expect(await prewarmed(page)).toBe(true);
});

for (const width of [960, 1440]) test(`a press that waits says Initialising… in the tool's own card, adds no button and runs by itself at ${width}`, async ({ page }) => {
  await page.setViewportSize({ width, height: 800 });
  const engine = await start(page, 'batch_rename');
  await page.locator('#v-tool [data-mfpick="folder"]').click();
  await expect(page.locator('#v-tool .wk-t')).toHaveText('Initialising…');
  await expect(page.locator('#v-tool .wk')).toHaveCount(1);
  await expect(sheet(page)).toHaveCount(0);
  expect(await buttonCount(page)).toBeLessThanOrEqual(3);
  await engine.answer(null);
  await expect(page.locator('.rc-none')).toHaveText('Every name already fits its file.');
  await expect(page.locator('[data-starting]')).toHaveCount(0);
  expect(engine.problems).toEqual([]);
});

test('a start that fails is said once with one way on, and the same press then works', async ({ page }) => {
  const engine = await start(page, 'batch_rename');
  await page.locator('#v-tool [data-mfpick="folder"]').click();
  await expect(page.locator('#v-tool .wk-t')).toHaveText('Initialising…');
  await engine.answer(FAILED);
  await expect(sheet(page)).toContainText('OfficeKit could not start this tool.');
  await expect(sheet(page)).toContainText('Nothing was changed and your files are still listed. Close this and press the action again.');
  expect(await buttonCount(page)).toBe(1);
  await sheet(page).getByRole('button', { name: 'Close' }).click();
  await expect(page.locator('.mf-chosen')).toContainText('Downloads');
  await expect(page.locator('#v-tool .wk')).toHaveCount(0);
  await expect(page.locator('#b-act')).toHaveText(/Read again/);
  await page.unroute('**/api/file-jobs**');
  await page.route('**/api/file-jobs**', route => route.fulfill({ json: /results/.test(route.request().url()) ? { files: [], fine: [], fineCount: 1, nothing: 0, skipped: {}, model: 'available', read: 1 } : { id: 'j2', state: 'ready' } }));
  await page.locator('#b-act').click();
  await expect(page.locator('.rc-none')).toBeVisible();
});

test('an engine that ended in the middle of work says so', async ({ page }) => {
  const engine = await start(page, 'batch_rename');
  await page.locator('#v-tool [data-mfpick="folder"]').click();
  await engine.answer(RESTARTED);
  await expect(sheet(page)).toContainText('OfficeKit had to restart this tool.');
  await expect(sheet(page)).toContainText('Files you saved are not affected. Press the action again.');
});

test('an open PDF the engine lost is closed and said to be lost, without reloading the window', async ({ page }) => {
  await start(page);
  await page.route('**/api/pdf-documents**', route => { const m = route.request().method(); return m === 'POST' ? route.fulfill({ status: 201, json: { id: 'd1', revision: 1, page_count: 1, pages: [{ page: 1, width: 200, height: 300, rotation: 0, crop_box: [0, 0, 200, 300] }], permissions: { can_edit: true } } }) : route.fulfill({ status: 404, json: {} }); });
  await page.evaluate(() => window.__emit('ready'));
  await goTool(page, 'pdf_editor');
  await page.locator('#v-tool .drop .btn').first().click();
  await expect.poll(() => page.evaluate(() => window.OfficeKitPdfOpen.open())).toBe(true);
  await page.evaluate(() => window.__emit('stopped'));
  await expect(sheet(page)).toContainText('the open PDF was closed.');
  await expect(sheet(page)).toContainText('Changes since the last save are lost. Open the PDF again to continue.');
  expect(await page.evaluate(() => window.OfficeKitPdfOpen.open())).toBe(false);
  await sheet(page).getByRole('button', { name: 'Close' }).click();
  await expect(page.locator('#v-tool .drop').first()).toBeVisible();
});
