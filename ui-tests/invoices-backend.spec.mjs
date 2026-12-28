import { goTool } from './go-tool.mjs';
import { mkdtemp, readdir, realpath, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, test } from '@playwright/test';
import { buttonCount, openApp, rec, serveCatalogue } from './catalogue-real.mjs';

// Invoices against the real local API (plan 2026-12-20-redesign-phase-d6b-invoices, D6b-2). The workspace is a temp
// folder the test creates, registered as a read-write selection with the test's native grant as the shell's folder
// picker does; the API's own data (the folder bindings) is the test server's temp OFFICEKIT_DATA_DIR
// (scripts/ui-test-api-server.mjs), so the user's real invoice store is never touched. A business profile, a client and an
// invoice with two lines are made through the page; the totals, the PDF, an edit, the issue and the void (1.0.190 has no
// delete: a document is withdrawn by voiding it) are checked against what the API stored in the folder.
const API = `http://127.0.0.1:${process.env.OFFICEKIT_UI_TEST_API_PORT || '19873'}`;
const AUTH = { authorization: `Bearer ${process.env.OFFICEKIT_UI_TEST_TOKEN}` };
const GRANT = { ...AUTH, 'x-officekit-native-grant': process.env.OFFICEKIT_UI_TEST_NATIVE_GRANT_TOKEN };
const TOOLS = [rec('invoice_manager', 'Invoices', 'Finance & Documents')];

async function start(page) {
  await page.addInitScript(() => {
    Object.assign(window, { __calls: [], __sel: [], __saved: [] });
    window.__TAURI__ = {
      core: { invoke: async (cmd, args) => {
        window.__calls.push({ command: cmd });
        if (cmd === 'license_state') return 'active';
        if (cmd === 'license_status') return { device_slots_used: 1, device_slots_allowed: 3 };
        if (cmd === 'file_intake_pending') return [];
        if (cmd === 'file_selection_open') return window.__sel.shift() || null;
        if (cmd === 'result_save') { window.__saved.push({ name: args.suggestedName, head: atob(args.base64Data).slice(0, 5) }); return { state: 'saved', name: args.suggestedName }; }
        return null;
      } },
      event: { listen: async () => () => {} },
    };
  });
  await serveCatalogue(page, { tools: TOOLS });
  return openApp(page);
}
const saved = page => page.evaluate(() => window.__saved);
const status = page => page.locator('#v-tool .ok-inv-status');

// Linux container gap, not yet diagnosed; the macOS CI job runs this test.
test('a client and a two-line invoice: totals, PDF, edit, issue and void, stored in the temp folder', { tag: '@linux-gap' }, async ({ page, request }) => {
  test.setTimeout(90_000);
  const dir = await realpath(await mkdtemp(join(tmpdir(), 'officekit-invoices-')));
  try {
    const problems = await start(page);
    const sel = await request.post(`${API}/api/file-selections`, { headers: GRANT, data: { paths: [dir], access: 'read-write' } });
    expect(sel.status()).toBe(201);
    await page.evaluate(s => window.__sel.push(s), await sel.json());
    await goTool(page, 'invoice_manager');
    const v = page.locator('#v-tool');
    await v.getByRole('button', { name: 'Choose a folder…' }).click();

    // The business profile wizard (1.0.190's), with a 10% tax.
    const wizard = v.locator('dialog.ok-invoice-profile-dialog');
    await expect(wizard).toBeVisible();
    await wizard.getByLabel('Business name').fill('Harbour Studio');
    await wizard.getByRole('button', { name: 'Continue' }).click();
    await wizard.getByLabel('Tax name (optional)').fill('GST');
    await wizard.getByLabel('Tax rate %').fill('10');
    await wizard.getByRole('button', { name: 'Finish' }).click();
    await expect(v.locator('.ok-inv-banner')).toHaveText('Business profile saved. Create your first invoice with New document.');
    await expect(v.locator('.ok-inv-profile')).toContainText('Harbour Studio · USD');
    expect(await buttonCount(page)).toBeLessThanOrEqual(3);

    // A new invoice for a new client, with two lines.
    await v.getByRole('button', { name: 'New document ▾' }).click();
    await v.getByRole('menuitem', { name: 'Invoice', exact: true }).click();
    await expect(v.locator('#invoice-heading')).toHaveText('New invoice');
    await v.getByRole('combobox', { name: 'Bill to' }).fill('Fabrikam');
    await v.getByRole('option', { name: '+ New client "Fabrikam"' }).dispatchEvent('mousedown');
    await expect(v.getByRole('combobox', { name: 'Bill to' })).toHaveValue('Fabrikam');
    await v.getByRole('combobox', { name: 'Item 1' }).fill('Design');
    await v.getByLabel('Quantity 1').fill('2');
    await v.getByLabel('Rate 1').fill('150');
    await v.getByLabel('Rate 1').press('Enter');
    await v.getByRole('combobox', { name: 'Item 2' }).fill('Hosting');
    await v.getByLabel('Quantity 2').fill('3');
    await v.getByLabel('Rate 2').fill('20');
    await expect(status(page)).toHaveText('Draft saved · just now', { timeout: 15_000 });
    const sums = v.locator('.ok-inv-sums');
    await expect(sums).toContainText('Subtotal$360.00');
    await expect(sums).toContainText('GST 10%$36.00');
    await expect(sums).toContainText('Total USD$396.00');
    await expect(v.locator('.ok-inv-amount')).toHaveText(['$330.00', '$66.00']); // each line with its tax, as the API totals it
    await expect(v.locator('.ok-inv-frame')).toHaveCount(1);
    await expect(v.locator('.ok-inv-live')).toHaveText('● Live');
    expect(await buttonCount(page)).toBeLessThanOrEqual(3);

    // The draft PDF.
    await v.getByRole('button', { name: 'Download PDF', exact: true }).click();
    await expect.poll(() => saved(page)).toEqual([{ name: 'invoice-draft.pdf', head: '%PDF-' }]);

    // Edit: three hosting months become five; the total follows and the folder holds the new figures.
    await v.getByLabel('Quantity 2').fill('5');
    await expect(sums).toContainText('Total USD$440.00', { timeout: 15_000 });
    await expect(status(page)).toHaveText('Draft saved · just now');
    // The page's workspace (the server may still list an earlier run's, whose folder is gone).
    const lib = { id: await page.evaluate(() => JSON.parse(localStorage.getItem('officekit.invoice-last-workspace.v1'))) };
    const biz = (await (await request.get(`${API}/api/invoice-libraries/${lib.id}/businesses`, { headers: AUTH })).json()).items[0];
    const docs = async () => (await (await request.get(`${API}/api/invoice-libraries/${lib.id}/documents?business_id=${biz.id}`, { headers: AUTH })).json()).items;
    expect((await docs()).map(d => [d.state, d.client.name, d.totals.subtotal, d.totals.total, d.draft.lines.map(l => [l.description, l.quantity, l.rate])]))
      .toEqual([['draft', 'Fabrikam', '400.00', '440.00', [['Design', '2', '150'], ['Hosting', '5', '20']]]]);

    // Issue, download the issued PDF, then void it.
    await v.getByRole('button', { name: 'Issue invoice' }).click();
    await expect(v.locator('#invoice-heading')).toHaveText(/^INV-\S+ · Fabrikam$/);
    const number = (await v.locator('#invoice-heading').textContent()).split(' · ')[0];
    await expect(v.locator('.ok-inv-banner')).toHaveText(`${number} issued.`);
    expect(await buttonCount(page)).toBeLessThanOrEqual(3);
    await v.getByRole('button', { name: 'Download PDF', exact: true }).click();
    await expect.poll(async () => (await saved(page)).at(-1)).toEqual({ name: `${number}.pdf`, head: '%PDF-' });
    await v.getByRole('button', { name: 'Void…' }).click();
    await v.getByLabel('Reason (optional)').fill('Wrong client');
    await v.getByRole('button', { name: 'Void invoice' }).click();
    await expect(v.locator('.ok-inv-banner')).toHaveText(`${number} voided.`);
    await expect(v.locator('.ok-inv-head .ok-inv-st')).toHaveText('Void');
    expect((await docs()).map(d => [d.number, d.state, d.totals.total])).toEqual([[number, 'void', '440.00']]);

    // Back on Documents the row reads Void; the workspace lives in the temp folder only.
    await v.getByRole('button', { name: 'Invoices ›' }).click();
    await expect(v.locator('.ok-inv-table tbody tr')).toHaveCount(1);
    await expect(v.locator('.ok-inv-table tbody tr')).toContainText(number);
    await expect(v.locator('.ok-inv-table tbody tr .ok-inv-st')).toHaveText('Void');
    expect((await readdir(dir)).length).toBeGreaterThan(0);
    expect(problems).toEqual([]);
  } finally { await rm(dir, { recursive: true, force: true }); }
});
