import { mkdtemp, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, test } from '@playwright/test';
import { openApp, rec, serveCatalogue } from './catalogue-real.mjs';

// The PDF editor against the real local PDF workspace (plan 2026-12-20-redesign-phase-d3b-editor-statements, Task D3b-4):
// a 2-page PDF written here is opened, a text note placed on page 2, the edit undone and redone, and the saved PDF read
// back through the API: still 2 pages, with the note on page 2. As in the packaged app the PDF reaches the workspace
// as a native file selection (the token-protected API refuses uploads); the Tauri bridge is stubbed to hand it over.
const API = `http://127.0.0.1:${process.env.OFFICEKIT_UI_TEST_API_PORT || '19873'}`;
const AUTH = { authorization: `Bearer ${process.env.OFFICEKIT_UI_TEST_TOKEN}` };
const GRANT = { ...AUTH, 'x-officekit-native-grant': process.env.OFFICEKIT_UI_TEST_NATIVE_GRANT_TOKEN };

async function select(request, path) {
  const r = await request.post(`${API}/api/file-selections`, { headers: GRANT, data: { paths: [path], access: 'read' } });
  expect(r.status()).toBe(201);
  return (await r.json()).id;
}

function makePdf(pages) {
  const objs = ['<< /Type /Catalog /Pages 2 0 R >>', `<< /Type /Pages /Kids [${Array.from({ length: pages }, (_, i) => `${4 + i * 2} 0 R`).join(' ')}] /Count ${pages} >>`,
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>'];
  for (let i = 0; i < pages; i++) {
    const text = `BT /F1 24 Tf 72 720 Td (Page ${i + 1}) Tj ET`;
    objs.push(`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 3 0 R >> >> /Contents ${5 + i * 2} 0 R >>`, `<< /Length ${text.length} >>\nstream\n${text}\nendstream`);
  }
  let out = '%PDF-1.4\n'; const at = [];
  objs.forEach((o, i) => { at.push(out.length); out += `${i + 1} 0 obj\n${o}\nendobj\n`; });
  const xref = out.length;
  out += `xref\n0 ${objs.length + 1}\n0000000000 65535 f \n${at.map(n => `${String(n).padStart(10, '0')} 00000 n \n`).join('')}`;
  out += `trailer\n<< /Size ${objs.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return Buffer.from(out, 'latin1');
}

// The first extraction or render after the API starts can be slow in a long combined run.
test.setTimeout(90_000);

test('a 2-page PDF gets a text note on page 2, undo and redo, and Download saves it', async ({ page, request }) => {
  const dir = await realpath(await mkdtemp(join(tmpdir(), 'officekit-pe-')));
  try {
    const input = join(dir, 'two-pages.pdf');
    await writeFile(input, makePdf(2));
    const selection = await select(request, input);
    await page.addInitScript(id => {
      window.__TAURI__ = {
        core: { invoke: async (cmd, args) => {
          if (cmd === 'license_state') return 'active';
          if (cmd === 'license_status') return { device_slots_used: 1, device_slots_allowed: 3 };
          if (cmd === 'file_selection_open') return { id, displayNames: ['two-pages.pdf'], access: 'read' };
          if (cmd === 'file_intake_pending') return [];
          if (cmd === 'result_save') { window.__saved = args; return { state: 'saved', name: args.suggestedName }; }
          return null;
        } },
        event: { listen: async () => () => {} },
      };
    }, selection);
    await serveCatalogue(page, { tools: [rec('pdf_editor', 'Edit, Annotate & Sign PDF', 'PDF & Documents')] });
    const problems = await openApp(page);
    await page.locator('.ni[data-nav="tools"]').click();
    await page.locator('#v-tools .tl[data-tool="pdf_editor"]').first().click();
    await page.locator('#v-tool [data-pe="open"]').click();
    await expect(page.locator('#status')).toContainText('PDF ready', { timeout: 30_000 });
    await expect(page.getByRole('navigation', { name: 'Pages' }).getByRole('button')).toHaveCount(2);
    await expect(page.locator('.pcx-paper img')).toHaveJSProperty('complete', true);
    expect(await page.locator('.pcx-paper img').evaluate(i => i.naturalWidth)).toBeGreaterThan(10);
    const idle = () => expect(page.locator('#v-tool .pcx-ed')).toHaveAttribute('aria-busy', 'false');
    await page.getByRole('button', { name: 'Page 2', exact: true }).click();
    await expect(page.getByRole('spinbutton', { name: 'Page' })).toHaveValue('2');
    await idle();
    await page.getByRole('button', { name: 'Text', exact: true }).click();
    await page.getByLabel('Text', { exact: true }).fill('Approved by OfficeKit');
    await page.locator('.pcx-side summary', { hasText: 'Place by coordinates' }).click();
    await page.getByRole('button', { name: 'Place on page' }).click();
    await expect(page.locator('#status')).toContainText('Changes applied', { timeout: 30_000 });
    await idle();
    await page.getByRole('button', { name: 'Undo', exact: true }).click();
    await expect(page.locator('#status')).toContainText('Revision restored', { timeout: 30_000 });
    await idle();
    await page.getByRole('button', { name: 'Redo', exact: true }).click();
    await expect(page.locator('#status')).toContainText('Revision restored', { timeout: 30_000 });
    await idle();
    await page.locator('#abar .btn.primary', { hasText: 'Download PDF' }).click();
    await expect(page.locator('#status')).toContainText('Saved edited.pdf', { timeout: 30_000 });
    const saved = await page.evaluate(() => window.__saved);
    expect(saved.suggestedName).toBe('edited.pdf');
    const bytes = Buffer.from(saved.base64Data, 'base64');
    expect(bytes.subarray(0, 5).toString()).toBe('%PDF-');
    // Read the saved PDF back through the workspace: 2 pages, and the note on page 2 only.
    const output = join(dir, 'edited.pdf');
    await writeFile(output, bytes);
    const opened = await request.post(`${API}/api/pdf-documents`, { headers: AUTH, multipart: { selection_id: await select(request, output) } });
    expect(opened.status()).toBe(201);
    const doc = await opened.json();
    expect(doc.page_count).toBe(2);
    const objects = async n => (await (await request.get(`${API}/api/pdf-documents/${doc.id}/objects?page=${n}&revision=${doc.revision}`, { headers: AUTH })).json()).objects;
    expect((await objects(2)).some(o => o.kind === 'annotation' && /Approved by OfficeKit/.test(o.text || ''))).toBe(true);
    expect((await objects(1)).some(o => o.kind === 'annotation')).toBe(false);
    await request.delete(`${API}/api/pdf-documents/${doc.id}`, { headers: AUTH });
    expect(problems).toEqual([]);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});
