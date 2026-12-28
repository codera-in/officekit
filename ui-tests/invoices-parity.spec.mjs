import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { expect, test } from '@playwright/test';
import { buttonCount, noHorizontalOverflow, openApp, rec, serveCatalogue } from './catalogue-real.mjs';
import { goTool } from './go-tool.mjs';

// What 1.0.190's Invoices browser tests asserted (legacy/ui-tests/invoices.spec.mjs), against the new window and the real
// local API: a first run through to an issued, part-paid, repeating invoice; a change made in another window; and a
// workspace that is reopened, lost and restored from a backup. Each test works in temp folders it makes and removes; the
// API keeps its own data in the test server's temp folder. The ledger is
// docs/parity/test-migration/browser-calculators-data-files.md.
const API = `http://127.0.0.1:${process.env.OFFICEKIT_UI_TEST_API_PORT || '19873'}`;
const AUTH = { authorization: `Bearer ${process.env.OFFICEKIT_UI_TEST_TOKEN}` };
const GRANT = { ...AUTH, 'x-officekit-native-grant': process.env.OFFICEKIT_UI_TEST_NATIVE_GRANT_TOKEN };
const TOOLS = [rec('invoice_manager', 'Invoices', 'Finance & Documents')];

async function start(page) {
  await page.addInitScript(([api, grant]) => {
    Object.assign(window, { __sel: null, __saved: [] });
    window.__TAURI__ = {
      core: { invoke: async (cmd, args) => {
        if (cmd === 'license_state') return 'active';
        if (cmd === 'license_status') return { device_slots_used: 1, device_slots_allowed: 3 };
        if (cmd === 'file_intake_pending') return [];
        if (cmd === 'file_selection_open') return window.__sel;
        if (cmd === 'result_save') { window.__saved.push({ name: args.suggestedName, data: args.base64Data }); return { state: 'saved', name: args.suggestedName }; }
        if (cmd === 'invoice_library_reconnect') { // the shell reconnects a workspace with its grant
          const response = await fetch(`${api}/api/invoice-libraries/${encodeURIComponent(args.bindingId)}/reconnections`, { method: 'POST', headers: { 'Content-Type': 'application/json', ...grant }, body: '{}' });
          const body = await response.json();
          if (!response.ok) throw new Error(body.error?.message || 'Reconnect failed.');
          return body;
        }
        return null;
      } },
      event: { listen: async () => () => {} },
    };
  }, [API, GRANT]);
  await serveCatalogue(page, { tools: TOOLS });
  return openApp(page);
}
const openInvoices = async page => { await goTool(page, 'invoice_manager'); await expect(page.locator('#v-tool')).toBeVisible(); };
const tempDir = async name => fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), `officekit-invoice-${name}-`)));
// The next folder or file chooser answers with this path.
async function selected(page, request, target, access = 'read-write') {
  const r = await request.post(`${API}/api/file-selections`, { headers: GRANT, data: { paths: [target], access } });
  expect(r.status()).toBe(201);
  await page.evaluate(value => { window.__sel = value; }, await r.json());
}
const lastSaved = page => page.evaluate(() => window.__saved.at(-1) || null);
// The house limit: at most three buttons on every invoices screen, and nothing wider than the window.
async function withinLimit(page) {
  expect(await buttonCount(page)).toBeLessThanOrEqual(3);
  expect(await noHorizontalOverflow(page)).toBe(true);
}
async function setUpWorkspace(page, request, root, { tax = true } = {}) {
  const screen = page.locator('#v-tool');
  await selected(page, request, root);
  await screen.getByRole('button', { name: 'Choose a folder…', exact: true }).click();
  const dialog = screen.getByRole('dialog');
  await dialog.getByLabel('Business name', { exact: true }).fill('Acme Studio');
  await dialog.getByLabel('Business address', { exact: true }).fill('12 Park Rd, Bengaluru');
  await dialog.getByRole('button', { name: 'Continue', exact: true }).click();
  if (tax) { await dialog.getByLabel('Tax name (optional)', { exact: true }).fill('GST'); await dialog.getByLabel('Tax rate %', { exact: true }).fill('18'); }
  await dialog.getByRole('button', { name: 'Finish', exact: true }).click();
  await expect(screen.getByRole('status').filter({ hasText: 'Business profile saved' })).toBeVisible();
}
async function tab(page, name) {
  const control = page.locator('#v-tool').getByRole('tab', { name, exact: true });
  await control.click(); await expect(control).toHaveAttribute('aria-selected', 'true');
}
async function addClient(page, name, email) {
  const screen = page.locator('#v-tool');
  await tab(page, 'Contacts');
  await screen.getByRole('button', { name: '+ New contact', exact: true }).click();
  await screen.getByLabel('Name', { exact: true }).fill(name);
  await screen.getByLabel('Email for invoices', { exact: true }).fill(email);
  await expect(screen.locator('.ok-inv-status')).toHaveText('Saved');
}

// Linux container gap, not yet diagnosed; the macOS CI job runs this test.
test('a first run through to an issued, part-paid, repeating invoice, with totals and a preview that follow the typing', { tag: '@linux-gap' }, async ({ page, request }) => {
  test.setTimeout(120_000);
  const root = await tempDir('ui');
  const screen = page.locator('#v-tool');
  const saves = [], previews = [];
  page.on('request', r => {
    if (/\/documents(\/[0-9a-f-]+)?$/.test(r.url()) && ['POST', 'PUT'].includes(r.method())) saves.push(r.url());
    if (r.url().endsWith('/document-previews')) previews.push(r.url());
  });
  // The API server is shared by both projects; show the first-run screen as a fresh install sees it.
  const fresh = route => (route.request().method() === 'GET' ? route.fulfill({ json: { items: [] } }) : route.fallback());
  try {
    const problems = await start(page);
    await page.route('**/api/invoice-libraries', fresh);
    await openInvoices(page);
    await expect(screen.getByRole('heading', { name: 'Start invoicing' })).toBeVisible();
    await page.unroute('**/api/invoice-libraries', fresh);
    await expect(screen).toContainText('Pick a folder');
    await expect(screen.getByRole('button', { name: 'Restore from a backup…' })).toBeVisible();
    await withinLimit(page);

    await setUpWorkspace(page, request, root);
    await expect(screen.locator('.ok-inv-tile')).toHaveCount(4);
    await expect(screen.locator('.ok-inv-tile').first()).toContainText('Outstanding');
    await withinLimit(page);

    await addClient(page, 'Fabrikam', 'ap@fabrikam.test');
    await expect(screen.getByRole('button', { name: 'New invoice for Fabrikam', exact: true })).toBeVisible();
    await withinLimit(page);

    await tab(page, 'Items');
    await screen.getByRole('button', { name: '+ New item', exact: true }).click();
    await screen.getByLabel('Name (only you see this)', { exact: true }).fill('Consulting hour');
    await screen.getByLabel('Unit', { exact: true }).fill('hr');
    await screen.getByLabel('Rate', { exact: true }).fill('120');
    await expect(screen.locator('.ok-inv-status')).toHaveText('Saved');
    await withinLimit(page);

    await tab(page, 'Documents');
    await screen.getByRole('button', { name: 'New document ▾', exact: true }).click();
    await screen.getByRole('menuitem', { name: 'Invoice', exact: true }).click();
    await expect(screen.getByRole('heading', { name: 'New invoice' })).toBeVisible();
    await screen.getByRole('combobox', { name: 'Bill to' }).fill('Fab');
    await screen.getByRole('option', { name: /Fabrikam/ }).click();
    const item = screen.getByRole('combobox', { name: 'Item 1', exact: true });
    await item.fill('con');
    await expect(screen.getByRole('option', { name: /Consulting hour/ })).toBeVisible();
    await item.press('Enter');
    // Choosing a saved item fills its rate and moves on to the quantity.
    await expect(screen.getByLabel('Quantity 1', { exact: true })).toBeFocused();
    await expect(screen.getByLabel('Rate 1', { exact: true })).toHaveValue('120');
    const savesBefore = saves.length;
    await screen.getByLabel('Quantity 1', { exact: true }).fill('3');
    // The API's totals: 3 × 120 = 360.00, GST 18% = 64.80, total 424.80.
    await expect(screen.locator('.ok-inv-sums')).toContainText('$424.80');
    await expect(screen.locator('.ok-inv-sums')).toContainText('GST 18%');
    await expect(screen.locator('.ok-inv-status')).toContainText('Draft saved');
    await expect(screen.locator('iframe.ok-inv-frame')).toHaveAttribute('src', /^blob:/);
    // A burst of typing is one save, not one for each key.
    const rate = screen.getByLabel('Rate 1', { exact: true });
    await rate.fill(''); await rate.pressSequentially('125', { delay: 40 });
    await expect(screen.locator('.ok-inv-sums')).toContainText('$442.50');
    expect(saves.length - savesBefore).toBeLessThanOrEqual(3);
    expect(previews.length).toBeLessThanOrEqual(saves.length);
    await expect(screen.getByRole('button', { name: 'Save draft' })).toHaveCount(0);
    await withinLimit(page);

    await screen.getByRole('button', { name: 'Issue invoice', exact: true }).click();
    await expect(screen.getByRole('heading', { name: 'INV-001 · Fabrikam' })).toBeVisible();
    await expect(screen.getByLabel('Amount', { exact: true })).toHaveValue('442.50');
    await expect(screen.getByRole('button', { name: 'Record $442.50', exact: true })).toBeVisible();
    await expect(screen.locator('.ok-inv-timeline')).toContainText('Issued');
    await expect(screen.locator('iframe.ok-inv-frame')).toHaveAttribute('src', /^blob:/);
    await withinLimit(page);

    await screen.getByRole('button', { name: 'Download PDF', exact: true }).click();
    await expect.poll(async () => (await lastSaved(page))?.name).toBe('INV-001.pdf');
    expect(Buffer.from((await lastSaved(page)).data, 'base64').subarray(0, 4).toString()).toBe('%PDF');

    await screen.getByLabel('Amount', { exact: true }).fill('100');
    await screen.getByRole('button', { name: 'Record $100.00', exact: true }).click();
    await expect(screen.getByRole('status').filter({ hasText: 'Payment of $100.00 recorded.' })).toBeVisible();
    await expect(screen.locator('.ok-inv-head .ok-inv-st')).toHaveText('Part paid');
    await expect(screen.getByLabel('Amount', { exact: true })).toHaveValue('342.50');
    await expect(screen.getByRole('button', { name: /Correct payment of \$100\.00/ })).toBeVisible();

    await screen.getByRole('button', { name: 'Repeat monthly…', exact: true }).click();
    await screen.getByRole('button', { name: 'Create schedule', exact: true }).click();
    await expect(screen.getByRole('status').filter({ hasText: 'Every month from' })).toBeVisible();
    await withinLimit(page);

    await screen.getByRole('button', { name: 'Invoices ›', exact: true }).click();
    await expect(screen.locator('.ok-inv-tile').first()).toContainText('$342.50');
    await screen.getByRole('tab', { name: /^Unpaid/ }).click();
    await expect(screen.locator('tbody tr')).toHaveCount(1);
    await screen.getByRole('searchbox', { name: 'Find documents' }).fill('nothing-matches');
    await expect(screen).toContainText('No matching documents.');
    await screen.getByRole('searchbox', { name: 'Find documents' }).fill('');
    await withinLimit(page);

    await tab(page, 'Recurring');
    await expect(screen.locator('tbody tr')).toHaveCount(1);
    await expect(screen.getByRole('button', { name: /^Pause / })).toBeVisible();
    await withinLimit(page);

    await tab(page, 'Reports');
    await expect(screen.getByRole('tab', { name: 'This month', exact: true })).toHaveAttribute('aria-selected', 'true');
    await expect(screen.locator('.ok-inv-tile').first()).toContainText('$442.50');
    await screen.getByRole('tab', { name: 'This year', exact: true }).click();
    await expect(screen.getByRole('tab', { name: 'This year', exact: true })).toHaveAttribute('aria-selected', 'true');
    await expect(screen.locator('tbody')).toContainText('Fabrikam');
    await withinLimit(page);
    await screen.getByRole('button', { name: 'Download CSV', exact: true }).click();
    await expect.poll(async () => (await lastSaved(page))?.name).toBe('invoice-report.csv');

    await screen.getByRole('button', { name: 'Invoice settings', exact: true }).click();
    await expect(screen.getByRole('heading', { name: 'Settings' })).toBeVisible();
    await screen.getByRole('button', { name: 'Invoice design', exact: true }).click();
    await expect(screen.locator('iframe.ok-inv-frame')).toHaveAttribute('src', /^blob:/);
    await screen.getByRole('button', { name: 'Bold', exact: true }).click();
    await expect(screen.locator('.ok-inv-status')).toHaveText('Saved');
    await expect(screen.getByRole('button', { name: 'Bold', exact: true })).toHaveAttribute('aria-pressed', 'true');
    await withinLimit(page);
    await screen.getByRole('button', { name: 'Taxes', exact: true }).click();
    await expect(screen).toContainText('GST 18%, added on top');
    await screen.getByRole('button', { name: 'Business details', exact: true }).click();
    await screen.getByLabel('Contact details', { exact: true }).fill('hello@acme.test');
    await expect(screen.locator('.ok-inv-status')).toHaveText('Saved');
    await withinLimit(page);
    expect(problems).toEqual([]);
  } finally { await fs.rm(root, { recursive: true, force: true }); }
});

// Linux container gap, not yet diagnosed; the macOS CI job runs this test.
test('a change made in another window keeps what was typed here and offers Reload', { tag: '@linux-gap' }, async ({ page, request }) => {
  test.setTimeout(90_000);
  const root = await tempDir('conflict');
  const screen = page.locator('#v-tool');
  try {
    await start(page);
    await openInvoices(page);
    await setUpWorkspace(page, request, root, { tax: false });
    await addClient(page, 'Northwind', 'billing@northwind.test');
    await screen.getByRole('button', { name: 'New invoice for Northwind', exact: true }).click();
    await screen.getByRole('combobox', { name: 'Item 1', exact: true }).fill('Design review');
    await screen.getByLabel('Rate 1', { exact: true }).fill('80');
    await expect(screen.locator('.ok-inv-status')).toContainText('Draft saved');
    // Another window changes the workspace: a client added through the API moves its revision on.
    const libraryId = await page.evaluate(() => JSON.parse(localStorage.getItem('officekit.invoice-last-workspace.v1')));
    const library = await (await request.get(`${API}/api/invoice-libraries/${libraryId}`, { headers: AUTH })).json();
    const created = await request.post(`${API}/api/invoice-libraries/${libraryId}/clients`, { headers: AUTH, data: { business_id: library.businesses[0].id, name: 'Other window', expected_revision: library.revision } });
    expect(created.status()).toBe(201);
    await screen.getByLabel('Rate 1', { exact: true }).fill('90');
    await expect(screen.locator('.ok-inv-status')).toContainText('Changed in another window');
    expect(JSON.parse(await page.evaluate(() => localStorage.getItem('officekit.invoice-draft.v1'))).editor.lines[0].rate).toBe('90');
    await screen.locator('.ok-inv-status').getByRole('button', { name: 'Reload', exact: true }).click();
    await expect(screen.locator('.ok-inv-status')).toContainText('Reloaded the saved version');
    await expect(screen.getByLabel('Rate 1', { exact: true })).toHaveValue('80');
    await withinLimit(page);
  } finally { await fs.rm(root, { recursive: true, force: true }); }
});

// Linux container gap, not yet diagnosed; the macOS CI job runs this test.
test('the last workspace reopens, one whose folder is gone offers Locate…, and a backup restores from the first screen', { tag: '@linux-gap' }, async ({ page, request }) => {
  test.setTimeout(90_000);
  const root = await tempDir('reopen'), destination = await tempDir('restore');
  const backupPath = `${destination}-backup.zip`;
  const screen = page.locator('#v-tool');
  const reopen = async () => { await page.reload(); await expect(page.locator('#v-start')).toBeVisible(); await openInvoices(page); };
  try {
    await start(page);
    await openInvoices(page);
    await setUpWorkspace(page, request, root, { tax: false });
    await screen.getByRole('button', { name: 'Invoice settings', exact: true }).click();
    await screen.getByRole('button', { name: 'Workspace & backup', exact: true }).click();
    await screen.getByRole('button', { name: 'Back up now', exact: true }).click();
    await expect.poll(async () => (await lastSaved(page))?.name).toBe('officekit-invoices-backup.zip');
    await fs.writeFile(backupPath, Buffer.from((await lastSaved(page)).data, 'base64'));
    await expect(screen).toContainText('Last backup');
    await withinLimit(page);

    await reopen();
    await expect(screen.getByRole('heading', { name: 'Invoices' })).toBeVisible();
    await expect(screen.locator('.ok-inv-tile')).toHaveCount(4);

    await fs.rm(root, { recursive: true, force: true });
    await reopen();
    await expect(screen.getByRole('heading', { name: 'Open an invoice workspace' })).toBeVisible();
    await expect(screen.locator('.ok-inv-workspaces li.missing').first()).toContainText('folder moved or missing');
    await expect(screen.getByRole('button', { name: 'Locate…', exact: true }).first()).toBeVisible();
    await withinLimit(page);

    await screen.getByRole('button', { name: 'Restore from a backup…', exact: true }).click();
    await expect(screen.getByRole('button', { name: 'Restore & open', exact: true })).toBeDisabled();
    await selected(page, request, backupPath, 'read');
    await screen.getByRole('button', { name: 'Choose backup file', exact: true }).click();
    await selected(page, request, destination);
    await screen.getByRole('button', { name: 'Choose destination folder', exact: true }).click();
    await withinLimit(page);
    await screen.getByRole('button', { name: 'Restore & open', exact: true }).click();
    await expect(screen.getByRole('status').filter({ hasText: 'Backup restored' })).toBeVisible();
    await expect(screen.getByRole('combobox', { name: 'Business profile' })).toContainText('Acme Studio');
  } finally { await fs.rm(root, { recursive: true, force: true }); await fs.rm(destination, { recursive: true, force: true }); await fs.rm(backupPath, { force: true }); }
});
