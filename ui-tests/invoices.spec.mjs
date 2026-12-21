import { test, expect } from '@playwright/test';
import { searchGallery } from './gallery-count.mjs';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

const apiOrigin = `http://127.0.0.1:${process.env.OFFICEKIT_UI_TEST_API_PORT || '19873'}`;
const auth = () => ({ authorization: `Bearer ${process.env.OFFICEKIT_UI_TEST_TOKEN}`, 'X-OfficeKit-Native-Grant': process.env.OFFICEKIT_UI_TEST_NATIVE_GRANT_TOKEN, origin: 'tauri://localhost' });
// Optional verification screenshots (set OFFICEKIT_UI_SHOTS to a folder); nothing is written by default.
const shotsDir = process.env.OFFICEKIT_UI_SHOTS || '';

// Background polls (system metrics) can still be in flight through the proxy route when a test ends.
test.afterEach(async ({ context }) => { await context.unrouteAll({ behavior: 'ignoreErrors' }); });

test.beforeEach(async ({ context, page }) => {
  await context.addInitScript(() => {
    localStorage.setItem('officekit.tour.dont_show', 'true'); localStorage.setItem('officekit.tour.version', '1.0.54'); localStorage.setItem('officekit.setup.done_v1', '1');
    window.__TAURI__ = { event: { listen: async () => () => {} }, core: { invoke: async (command, args) => {
      if (command === 'file_selection_open') return window.__invoiceSelected;
      if (command === 'result_save') { window.__invoiceSaved = args; return { state: 'saved', name: args.suggestedName }; }
      if (command === 'invoice_library_reconnect') {
        // The native command reconnects with the grant credential; the proxy route adds it here.
        const response = await fetch(`/api/invoice-libraries/${encodeURIComponent(args.bindingId)}/reconnections`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' });
        const body = await response.json();
        if (!response.ok) throw new Error(body.error?.message || 'Reconnect failed.');
        return body;
      }
      return null;
    } } };
  });
  await context.route('**/api/**', async route => {
    const url = new URL(route.request().url());
    const response = await route.fetch({ url: `${apiOrigin}${url.pathname}${url.search}`, headers: { ...route.request().headers(), ...auth() } });
    await route.fulfill({ response });
  });
  await openInvoices(page);
});

async function openInvoices(page) {
  await page.goto('/?tour=off');
  await page.locator('[data-sidebar-tab="tools"]').click();
  await searchGallery(page, expect, 'invoice');
  await page.locator('[data-open-tool="invoice_manager"]:visible').first().click();
  await expect(page.locator('#tab-invoices')).toBeVisible();
}

async function selected(page, selectedPath, access = 'read-write') {
  const response = await page.request.post(`${apiOrigin}/api/file-selections`, { headers: auth(), data: { paths: [await fs.realpath(selectedPath)], access } });
  expect(response.status()).toBe(201);
  await page.evaluate(value => { window.__invoiceSelected = value; }, await response.json());
}

// AGENTS.md button limit: every invoices screen shows at most 3 buttons; each screen asserts its exact count.
async function buttons(page, expected) {
  const counted = await page.locator('#tab-invoices button.btn:visible').allTextContents();
  expect(counted.length, counted.join(', ')).toBe(expected);
  expect(counted.length).toBeLessThanOrEqual(3);
  const overflow = await page.evaluate(() => ({ width: document.documentElement.scrollWidth, viewport: innerWidth }));
  expect(overflow.width).toBeLessThanOrEqual(overflow.viewport);
}

async function shot(page, name, testInfo) {
  if (!shotsDir) return;
  await fs.mkdir(shotsDir, { recursive: true });
  await page.screenshot({ path: path.join(shotsDir, `${name}-${testInfo.project.name}.png`) });
}

async function setUpWorkspace(page, root, { tax = true } = {}) {
  const screen = page.locator('#tab-invoices');
  await selected(page, root);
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
  const control = page.locator('#tab-invoices').getByRole('tab', { name, exact: true });
  await control.click(); await expect(control).toHaveAttribute('aria-selected', 'true');
}

async function addClient(page, name, email) {
  const screen = page.locator('#tab-invoices');
  await tab(page, 'Contacts');
  await screen.getByRole('button', { name: '+ New contact', exact: true }).click();
  await screen.getByLabel('Name', { exact: true }).fill(name);
  await screen.getByLabel('Email for invoices', { exact: true }).fill(email);
  await expect(screen.locator('.ok-inv-status')).toHaveText('Saved');
}

test('first run to an issued, part-paid, repeating invoice with live totals and preview', async ({ page }, testInfo) => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'officekit-invoice-ui-'));
  const screen = page.locator('#tab-invoices');
  const saves = []; const previews = [];
  page.on('request', request => {
    const url = request.url();
    if (/\/documents(\/[0-9a-f-]+)?$/.test(url) && ['POST', 'PUT'].includes(request.method())) saves.push(url);
    if (url.endsWith('/document-previews')) previews.push(url);
  });
  // The API server is shared by both projects; show the first-run screen as a fresh install sees it.
  const fresh = route => (route.request().method() === 'GET' ? route.fulfill({ json: { items: [] } }) : route.fallback());
  await page.route('**/api/invoice-libraries', fresh);
  try {
    await openInvoices(page);
    await expect(screen.getByRole('heading', { name: 'Start invoicing' })).toBeVisible();
    await page.unroute('**/api/invoice-libraries', fresh);
    await expect(screen).toContainText('Pick a folder');
    await expect(screen.getByRole('button', { name: 'Restore from a backup…' })).toBeVisible();
    await buttons(page, 1);
    await shot(page, '01-first-run', testInfo);

    await setUpWorkspace(page, root);
    await expect(screen.locator('.ok-inv-tile')).toHaveCount(4);
    await expect(screen.locator('.ok-inv-tile').first()).toContainText('Outstanding');
    await buttons(page, 1);

    await addClient(page, 'Fabrikam', 'ap@fabrikam.test');
    await buttons(page, 1);
    await expect(screen.getByRole('button', { name: 'New invoice for Fabrikam', exact: true })).toBeVisible();
    await shot(page, '05-clients', testInfo);

    await tab(page, 'Items');
    await screen.getByRole('button', { name: '+ New item', exact: true }).click();
    await screen.getByLabel('Name (only you see this)', { exact: true }).fill('Consulting hour');
    await screen.getByLabel('Unit', { exact: true }).fill('hr');
    await screen.getByLabel('Rate', { exact: true }).fill('120');
    await expect(screen.locator('.ok-inv-status')).toHaveText('Saved');
    await buttons(page, 1);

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
    await expect(screen.getByLabel('Quantity 1', { exact: true })).toBeFocused();
    await expect(screen.getByLabel('Rate 1', { exact: true })).toHaveValue('120');
    const savesBefore = saves.length;
    await screen.getByLabel('Quantity 1', { exact: true }).pressSequentially('3', { delay: 30 });
    await screen.getByLabel('Quantity 1', { exact: true }).fill('3');
    // Server totals: 3 × 120 = 360.00, GST 18% = 64.80, total 424.80.
    await expect(screen.locator('.ok-inv-sums')).toContainText('$424.80');
    await expect(screen.locator('.ok-inv-sums')).toContainText('GST 18%');
    await expect(screen.locator('.ok-inv-status')).toContainText('Draft saved');
    await expect(screen.locator('iframe.ok-inv-frame')).toHaveAttribute('src', /^blob:/);
    // Debounced: a burst of typing is one save, not one per key.
    const rate = screen.getByLabel('Rate 1', { exact: true });
    await rate.fill(''); await rate.pressSequentially('125', { delay: 40 });
    await expect(screen.locator('.ok-inv-sums')).toContainText('$442.50');
    expect(saves.length - savesBefore).toBeLessThanOrEqual(3);
    expect(previews.length).toBeLessThanOrEqual(saves.length);
    await expect(screen.getByRole('button', { name: 'Save draft' })).toHaveCount(0);
    await buttons(page, 2);
    await shot(page, '03-editor-live-preview', testInfo);

    await screen.getByRole('button', { name: 'Issue invoice', exact: true }).click();
    await expect(screen.getByRole('heading', { name: 'INV-001 · Fabrikam' })).toBeVisible();
    await expect(screen.getByLabel('Amount', { exact: true })).toHaveValue('442.50');
    await expect(screen.getByRole('button', { name: 'Record $442.50', exact: true })).toBeVisible();
    await expect(screen.locator('.ok-inv-timeline')).toContainText('Issued');
    const docked = screen.locator('.ok-invoice-actions[data-officekit-docked="true"]');
    await expect(docked).toBeVisible();
    await expect(docked.locator('button.btn:visible')).toHaveCount(3);
    await buttons(page, 3);
    await expect(screen.locator('iframe.ok-inv-frame')).toHaveAttribute('src', /^blob:/);
    await shot(page, '04-issued', testInfo);

    await screen.getByRole('button', { name: 'Download PDF', exact: true }).click();
    await expect.poll(() => page.evaluate(() => window.__invoiceSaved?.suggestedName)).toBe('INV-001.pdf');
    const pdf = await page.evaluate(() => window.__invoiceSaved);
    expect(Buffer.from(pdf.base64Data, 'base64').subarray(0, 4).toString()).toBe('%PDF');

    await screen.getByLabel('Amount', { exact: true }).fill('100');
    await screen.getByRole('button', { name: 'Record $100.00', exact: true }).click();
    await expect(screen.getByRole('status').filter({ hasText: 'Payment of $100.00 recorded.' })).toBeVisible();
    await expect(screen.locator('.ok-inv-head .ok-inv-st')).toHaveText('Part paid');
    await expect(screen.getByLabel('Amount', { exact: true })).toHaveValue('342.50');
    await expect(screen.getByRole('button', { name: /Correct payment of \$100\.00/ })).toBeVisible();

    await screen.getByRole('button', { name: 'Repeat monthly…', exact: true }).click();
    await screen.getByRole('button', { name: 'Create schedule', exact: true }).click();
    await expect(screen.getByRole('status').filter({ hasText: 'Every month from' })).toBeVisible();
    await buttons(page, 3);

    await screen.getByRole('button', { name: 'Invoices ›', exact: true }).click();
    await expect(screen.locator('.ok-inv-tile').first()).toContainText('$342.50');
    await screen.getByRole('tab', { name: /^Unpaid/ }).click();
    await expect(screen.locator('tbody tr')).toHaveCount(1);
    await screen.getByRole('searchbox', { name: 'Find documents' }).fill('nothing-matches');
    await expect(screen).toContainText('No matching documents.');
    await screen.getByRole('searchbox', { name: 'Find documents' }).fill('');
    await buttons(page, 1);
    await shot(page, '02-home', testInfo);

    await tab(page, 'Recurring');
    await expect(screen.locator('tbody tr')).toHaveCount(1);
    await expect(screen.getByRole('button', { name: /^Pause / })).toBeVisible();
    await buttons(page, 0);

    await tab(page, 'Reports');
    await expect(screen.getByRole('tab', { name: 'This month', exact: true })).toHaveAttribute('aria-selected', 'true');
    await expect(screen.locator('.ok-inv-tile').first()).toContainText('$442.50');
    await screen.getByRole('tab', { name: 'This year', exact: true }).click();
    await expect(screen.getByRole('tab', { name: 'This year', exact: true })).toHaveAttribute('aria-selected', 'true');
    await expect(screen.locator('tbody')).toContainText('Fabrikam');
    await buttons(page, 1);
    await shot(page, '06-reports', testInfo);
    await screen.getByRole('button', { name: 'Download CSV', exact: true }).click();
    await expect.poll(() => page.evaluate(() => window.__invoiceSaved?.suggestedName)).toBe('invoice-report.csv');

    await screen.getByRole('button', { name: 'Invoice settings', exact: true }).click();
    await expect(screen.getByRole('heading', { name: 'Settings' })).toBeVisible();
    await screen.getByRole('button', { name: 'Invoice design', exact: true }).click();
    await expect(screen.locator('iframe.ok-inv-frame')).toHaveAttribute('src', /^blob:/);
    await screen.getByRole('button', { name: 'Bold', exact: true }).click();
    await expect(screen.locator('.ok-inv-status')).toHaveText('Saved');
    await expect(screen.getByRole('button', { name: 'Bold', exact: true })).toHaveAttribute('aria-pressed', 'true');
    await buttons(page, 0);
    await shot(page, '07-settings-design', testInfo);
    await screen.getByRole('button', { name: 'Taxes', exact: true }).click();
    await expect(screen).toContainText('GST 18%, added on top');
    await screen.getByRole('button', { name: 'Business details', exact: true }).click();
    await screen.getByLabel('Contact details', { exact: true }).fill('hello@acme.test');
    await expect(screen.locator('.ok-inv-status')).toHaveText('Saved');
    await buttons(page, 0);
  } finally { await fs.rm(root, { recursive: true, force: true }); }
});

test('a conflicting change keeps the local draft and offers Reload', async ({ page }) => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'officekit-invoice-conflict-'));
  const screen = page.locator('#tab-invoices');
  try {
    await setUpWorkspace(page, root, { tax: false });
    await addClient(page, 'Northwind', 'billing@northwind.test');
    await screen.getByRole('button', { name: 'New invoice for Northwind', exact: true }).click();
    await screen.getByRole('combobox', { name: 'Item 1', exact: true }).fill('Design review');
    await screen.getByLabel('Rate 1', { exact: true }).fill('80');
    await expect(screen.locator('.ok-inv-status')).toContainText('Draft saved');
    // Another window changes the workspace: bump the revision through the API.
    const libraryId = await page.evaluate(() => JSON.parse(localStorage.getItem('officekit.invoice-last-workspace.v1')));
    const library = await (await page.request.get(`${apiOrigin}/api/invoice-libraries/${libraryId}`, { headers: auth() })).json();
    const businessId = library.businesses[0].id;
    const created = await page.request.post(`${apiOrigin}/api/invoice-libraries/${libraryId}/clients`, { headers: auth(), data: { business_id: businessId, name: 'Other window', expected_revision: library.revision } });
    expect(created.status()).toBe(201);
    await screen.getByLabel('Rate 1', { exact: true }).fill('90');
    await expect(screen.locator('.ok-inv-status')).toContainText('Changed in another window');
    expect(JSON.parse(await page.evaluate(() => localStorage.getItem('officekit.invoice-draft.v1'))).editor.lines[0].rate).toBe('90');
    await screen.locator('.ok-inv-status').getByRole('button', { name: 'Reload', exact: true }).click();
    await expect(screen.locator('.ok-inv-status')).toContainText('Reloaded the saved version');
    await expect(screen.getByLabel('Rate 1', { exact: true })).toHaveValue('80');
    await buttons(page, 2);
  } finally { await fs.rm(root, { recursive: true, force: true }); }
});

test('the last workspace reopens, a missing one offers Locate…, and a backup restores from the first screen', async ({ page }, testInfo) => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'officekit-invoice-reopen-'));
  const destination = await fs.mkdtemp(path.join(os.tmpdir(), 'officekit-invoice-restore-'));
  const screen = page.locator('#tab-invoices');
  try {
    await setUpWorkspace(page, root, { tax: false });
    await screen.getByRole('button', { name: 'Invoice settings', exact: true }).click();
    await screen.getByRole('button', { name: 'Workspace & backup', exact: true }).click();
    await screen.getByRole('button', { name: 'Back up now', exact: true }).click();
    await expect.poll(() => page.evaluate(() => window.__invoiceSaved?.suggestedName)).toBe('officekit-invoices-backup.zip');
    const backup = await page.evaluate(() => window.__invoiceSaved);
    const backupPath = path.join(destination, '..', `${path.basename(destination)}-backup.zip`);
    await fs.writeFile(backupPath, Buffer.from(backup.base64Data, 'base64'));
    await expect(screen).toContainText('Last backup');
    await buttons(page, 0);

    await openInvoices(page);
    await expect(screen.getByRole('heading', { name: 'Invoices' })).toBeVisible();
    await expect(screen.locator('.ok-inv-tile')).toHaveCount(4);

    await fs.rm(root, { recursive: true, force: true });
    await openInvoices(page);
    await expect(screen.getByRole('heading', { name: 'Open an invoice workspace' })).toBeVisible();
    await expect(screen.locator('.ok-inv-workspaces li.missing')).toContainText('folder moved or missing');
    await expect(screen.getByRole('button', { name: 'Locate…', exact: true })).toBeVisible();
    await buttons(page, 1);
    await shot(page, '01-workspace-list', testInfo);

    await screen.getByRole('button', { name: 'Restore from a backup…', exact: true }).click();
    await expect(screen.getByRole('button', { name: 'Restore & open', exact: true })).toBeDisabled();
    await selected(page, backupPath, 'read');
    await screen.getByRole('button', { name: 'Choose backup file', exact: true }).click();
    await selected(page, destination);
    await screen.getByRole('button', { name: 'Choose destination folder', exact: true }).click();
    await buttons(page, 1);
    await screen.getByRole('button', { name: 'Restore & open', exact: true }).click();
    await expect(screen.getByRole('status').filter({ hasText: 'Backup restored' })).toBeVisible();
    await expect(screen.getByRole('combobox', { name: 'Business profile' })).toContainText('Acme Studio');
    await fs.rm(backupPath, { force: true });
  } finally { await fs.rm(root, { recursive: true, force: true }); await fs.rm(destination, { recursive: true, force: true }); }
});
