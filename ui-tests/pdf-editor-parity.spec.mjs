import { mkdtemp, readFile, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, test } from '@playwright/test';
import { goTool } from './go-tool.mjs';
import { openApp, rec, serveCatalogue } from './catalogue-real.mjs';
import { API, AUTH, textPdf } from './pdf-parity-kit.mjs';

// The PDF editor on the real local PDF workspace, for what the parked pdf-editor-api spec asserted and
// pdf-editor-backend does not: a note already on the page is edited through the selection list (the one filled
// button becomes Apply edit until it is applied), the certificate inspector fits the window, and the original
// file on disk is never written. The PDF reaches the workspace as a native file selection, as in the app.
const GRANT = { ...AUTH, 'x-officekit-native-grant': process.env.OFFICEKIT_UI_TEST_NATIVE_GRANT_TOKEN };
const select = async (request, path) => { const r = await request.post(`${API}/api/file-selections`, { headers: GRANT, data: { paths: [path], access: 'read' } }); expect(r.status()).toBe(201); return (await r.json()).id; };
test.setTimeout(120_000);

test('a note on the page is edited through the selection list, Apply edit stands in for Download until applied, and the original is not written', async ({ page, request }) => {
  const dir = await realpath(await mkdtemp(join(tmpdir(), 'officekit-pe-parity-')));
  try {
    const input = join(dir, 'original.pdf'), source = textPdf([['Original document text']]);
    await writeFile(input, source);
    const selection = await select(request, input);
    await page.addInitScript(id => {
      window.__TAURI__ = { core: { invoke: async (cmd, args) => {
        if (cmd === 'license_state') return 'active';
        if (cmd === 'license_status') return { device_slots_used: 1, device_slots_allowed: 3 };
        if (cmd === 'file_selection_open') return { id, displayNames: ['original.pdf'], access: 'read' };
        if (cmd === 'file_intake_pending') return [];
        if (cmd === 'result_save') { window.__saved = args; return { state: 'saved', name: args.suggestedName }; }
        return null;
      } }, event: { listen: async () => () => {} } };
    }, selection);
    await serveCatalogue(page, { tools: [rec('pdf_editor', 'Edit, Annotate & Sign PDF', 'PDF & Documents')] });
    const problems = await openApp(page);
    await goTool(page, 'pdf_editor');
    await page.locator('#v-tool [data-pe="open"]').click();
    const status = page.locator('#status'), primary = page.locator('#abar .btn.primary:visible');
    const idle = () => expect(page.locator('#v-tool .pcx-ed')).toHaveAttribute('aria-busy', 'false', { timeout: 30_000 });
    await expect(status).toContainText('PDF ready', { timeout: 30_000 });

    // The certificate inspector, in both looks: nothing runs off the window and the page stays inside its stage.
    await page.getByRole('button', { name: 'Sign', exact: true }).click();
    await page.getByRole('button', { name: 'Sign with certificate', exact: true }).click();
    await expect(primary).toHaveText('Read certificates');
    for (const theme of ['light', 'dark']) {
      await page.evaluate(value => { document.documentElement.dataset.theme = value; }, theme);
      await page.getByRole('combobox', { name: 'Zoom' }).selectOption('page');
      await idle();
      const fit = () => page.evaluate(() => {
        const box = e => e.getBoundingClientRect(), paper = document.querySelector('.pcx-paper'), p = box(paper), stage = box(paper.parentElement);
        return { wide: document.documentElement.scrollWidth <= innerWidth, paperIn: p.width <= stage.width + 1 && p.height <= stage.height + 1,
          side: box(document.querySelector('.pcx-side')).right <= innerWidth, inView: p.bottom <= innerHeight + 1 };
      });
      await expect.poll(fit, { message: theme }).toEqual({ wide: true, paperIn: true, side: true, inView: true });
    }
    await page.evaluate(() => { delete document.documentElement.dataset.theme; });

    await page.getByRole('button', { name: 'Annotate', exact: true }).click();
    await page.getByRole('button', { name: 'Text', exact: true }).click();
    await page.getByLabel('Text', { exact: true }).fill('Reviewed annotation');
    await page.locator('.pcx-side summary', { hasText: 'Place by coordinates' }).click();
    await page.getByRole('button', { name: 'Place on page' }).click();
    await expect(status).toContainText('Changes applied', { timeout: 30_000 });
    await idle();
    const list = page.locator('select[data-pdf-selection]'), note = list.locator('option', { hasText: 'Reviewed annotation' });
    await expect(note).toHaveCount(1);
    await list.selectOption(await note.getAttribute('value'));
    await page.getByLabel('Annotation text', { exact: true }).fill('Edited annotation');
    await expect(primary).toHaveText('Apply edit'); // one filled button: Download is away until the change is applied
    await expect(page.locator('#abar .btn:visible', { hasText: 'Download PDF' })).toHaveCount(0);
    await primary.click();
    await expect(status).toContainText('Changes applied', { timeout: 30_000 });
    await idle();
    await expect(primary).toHaveText('Download PDF');
    await primary.click();
    await expect(status).toContainText('Saved edited.pdf', { timeout: 30_000 });
    const saved = await page.evaluate(() => window.__saved);
    expect(saved.suggestedName).toBe('edited.pdf');
    // Close gives the document back: the workspace holds only a few at a time.
    const released = page.waitForResponse(r => r.request().method() === 'DELETE' && /\/api\/pdf-documents\//.test(r.url()));
    await page.getByRole('button', { name: 'Close', exact: true }).click();
    expect((await released).status()).toBeLessThan(300);
    await expect(page.locator('#v-tool [data-pe="open"]')).toBeVisible();
    const bytes = Buffer.from(saved.base64Data, 'base64'), output = join(dir, 'edited.pdf');
    expect(bytes.subarray(0, 5).toString()).toBe('%PDF-');
    await writeFile(output, bytes);
    const opened = await request.post(`${API}/api/pdf-documents`, { headers: AUTH, multipart: { selection_id: await select(request, output) } });
    const doc = await opened.json();
    const { objects } = await (await request.get(`${API}/api/pdf-documents/${doc.id}/objects?page=1&revision=${doc.revision}`, { headers: AUTH })).json();
    await request.delete(`${API}/api/pdf-documents/${doc.id}`, { headers: AUTH });
    const notes = objects.filter(o => o.kind === 'annotation').map(o => o.text);
    expect(notes).toEqual(['Edited annotation']);
    expect((await readFile(input)).equals(source)).toBe(true);
    expect(problems).toEqual([]);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});
