import { goTool } from './go-tool.mjs';
import { expect, test } from '@playwright/test';
import { buttonCount, noHorizontalOverflow, openApp, rec, serveCatalogue } from './catalogue-real.mjs';

// Invoices on a stubbed API and shell (plan 2026-12-20-redesign-phase-d6b-invoices, D6b-2): the 8 entries run 1.0.190's
// invoice workbench. It opens on this Mac's workspaces (never the prototype's sample), a locked or checking Mac sends
// nothing, each entry's preset follows the opening load, and a re-render keeps an open draft.
const TOOLS = [rec('invoice_manager', 'Invoices', 'Finance & Documents'), rec('invoice_purchase_order', 'Purchase order', 'Finance & Documents', { search_only: true }),
  rec('invoice_amount_in_words', 'Amount in words', 'Finance & Documents', { search_only: true }), rec('loan_emi', 'Loan EMI', 'Calculators')];
const USD = { id: 'usd', code: 'USD', name: 'US dollar', symbol: '$', precision: 2, placement: 'before', grouping: 'western', decimal_separator: '.', grouping_separator: ',' };
const business = name => ({ id: 'biz', profile_name: name, name, address: '', contact: '', registrations: [], currencies: [USD], default_currency_id: 'usd',
  tax_profiles: [{ id: 'tax', name: 'No tax', inclusive: false, rows: [] }], default_tax_profile_id: 'tax',
  templates: [{ id: 'tpl', name: 'Classic', layout: 'Classic', paper: 'A4', logo_id: null, logo_size: 'medium', logo_placement: 'left', accent: '#16749a', labels: {}, columns: ['description', 'quantity', 'rate', 'amount'], footer: '', amount_in_words: 'off' }],
  default_template_id: 'tpl', payment_methods: [], numbering: {}, revision: 1 });

// The invoice API: state.bindings, state.businesses, state.down (503 everywhere).
async function serveInvoices(page, state) {
  const seen = [];
  await page.route('**/api/invoice-**', async route => {
    const req = route.request(), url = new URL(req.url()), p = url.pathname;
    seen.push(`${req.method()} ${p}`);
    if (state.down) return route.fulfill({ status: 503, json: { detail: 'The invoice service is unavailable.' } });
    const lib = { id: 'lib', label: 'Invoices', status: 'ready', revision: 3, businesses: state.businesses, capabilities: { write: true, direct_folder: true, sync: false } };
    if (p === '/api/invoice-libraries') return route.fulfill(req.method() === 'POST' ? { status: 201, json: lib } : { json: { items: state.bindings, next_cursor: null } });
    if (p === '/api/invoice-libraries/lib') return route.fulfill({ json: lib });
    if (p === '/api/invoice-libraries/lib/businesses') return route.fulfill({ json: { items: state.businesses, next_cursor: null } });
    if (/\/(clients|items|documents|schedules)$/.test(p)) return route.fulfill({ json: { items: [], next_cursor: null } });
    if (p.endsWith('/reports')) return route.fulfill({ json: { invoiced: '0.00', received: '0.00', outstanding: '0.00', overdue: '0.00', currency: USD, clients: [] } });
    if (p.endsWith('/document-previews')) return route.fulfill({ status: 200, contentType: 'application/pdf', body: '%PDF-1.4\n%%EOF' });
    return route.fulfill({ status: 404, json: { detail: 'not stubbed' } });
  });
  return seen;
}
async function start(page, { lic = 'active', bindings = [], businesses = [business('Harbour Studio')], down = false, remembered = null } = {}) {
  await page.addInitScript(([lic, remembered]) => {
    Object.assign(window, { __lic: lic, __calls: [], __sel: [] });
    if (remembered) localStorage.setItem('officekit.invoice-last-workspace.v1', JSON.stringify(remembered));
    window.__TAURI__ = {
      core: { invoke: async (cmd, args) => {
        window.__calls.push({ command: cmd, args: args ?? null });
        if (cmd === 'license_state') return window.__lic;
        if (cmd === 'license_status') return { device_slots_used: 1, device_slots_allowed: 3 };
        if (cmd === 'file_intake_pending') return [];
        if (cmd === 'file_selection_open') return window.__sel.shift() || null;
        if (cmd === 'invoice_library_reconnect') return { id: 'lib', label: 'Invoices', status: 'ready', revision: 3, businesses: [] };
        return null;
      } },
      event: { listen: async () => () => {} },
    };
  }, [lic, remembered]);
  const state = { bindings, businesses, down };
  await serveCatalogue(page, { tools: TOOLS });
  const seen = await serveInvoices(page, state);
  const problems = await openApp(page);
  return { seen, problems, state };
}
const open = async (page, id) => {
  await goTool(page, id);
  await expect(page.locator('#v-tool')).toBeVisible();
};
const palette = async (page, name) => {
  await page.keyboard.press('Meta+k');
  await page.locator('#pin').fill(name);
  await page.locator('#pal .res').filter({ has: page.locator('b', { hasText: new RegExp(`^${name}$`) }) }).first().click();
};
const calls = (page, cmd) => page.evaluate(c => window.__calls.filter(x => x.command === c).map(x => x.args), cmd);
const v = page => page.locator('#v-tool');

test('opens on this Mac’s workspaces, empty, never the prototype’s sample', async ({ page }) => {
  const { seen, problems } = await start(page);
  await open(page, 'invoice_manager');
  await expect(v(page).locator('#invoice-heading')).toHaveText('Start invoicing');
  await expect(v(page)).toContainText('Invoices, clients and PDFs are kept in one folder on this Mac.');
  await expect(v(page)).not.toContainText('Northwind');
  await expect(v(page)).not.toContainText('INV-0042');
  await expect(page.locator('#abar')).not.toHaveClass(/\bon\b/);
  expect(await buttonCount(page)).toBeLessThanOrEqual(3);
  expect(seen).toEqual(['GET /api/invoice-libraries']);
  expect(await noHorizontalOverflow(page)).toBe(true);
  expect(problems).toEqual([]);
});

test('Choose a folder… opens the folder through the shell and lists the profile’s documents', async ({ page }) => {
  const { seen } = await start(page);
  await page.evaluate(() => window.__sel.push({ id: 'sel-1', displayNames: ['Invoices'] }));
  await open(page, 'invoice_manager');
  await v(page).getByRole('button', { name: 'Choose a folder…' }).click();
  await expect(v(page).locator('#invoice-heading')).toHaveText('Invoices');
  await expect(v(page).locator('.ok-inv-profile')).toContainText('Harbour Studio · USD');
  await expect(v(page)).toContainText('No documents yet. New document starts one.');
  await expect(v(page).getByRole('button', { name: 'New document ▾' })).toBeVisible();
  expect(await calls(page, 'file_selection_open')).toEqual([{ mode: 'folder', access: 'read-write' }]);
  expect(seen).toContain('POST /api/invoice-libraries');
  expect(await buttonCount(page)).toBeLessThanOrEqual(3);
  // Leaving and coming back opens the folder again (1.0.190 refreshed on every visit), still on Documents.
  await page.locator('.ni[data-nav="tools"]').click();
  const before = seen.filter(x => x === 'GET /api/invoice-libraries/lib').length;
  await open(page, 'invoice_manager');
  await expect(v(page).locator('.ok-inv-table-host')).toBeVisible();
  await expect.poll(() => seen.filter(x => x === 'GET /api/invoice-libraries/lib').length).toBeGreaterThan(before);
});

test('a locked Mac sends nothing and Choose a folder… asks to activate first', async ({ page }) => {
  const { seen } = await start(page, { lic: 'locked', bindings: [{ id: 'lib', label: 'Invoices' }], remembered: 'lib' });
  await open(page, 'invoice_manager');
  await expect(v(page)).toContainText('Invoices and receipts is part of the full version.');
  await v(page).getByRole('button', { name: 'Choose a folder…' }).click();
  await expect(page.locator('#v-activate')).toBeVisible();
  expect(seen).toEqual([]);
  expect(await calls(page, 'file_selection_open')).toEqual([]);
  expect(await calls(page, 'invoice_library_reconnect')).toEqual([]);
  expect(await buttonCount(page)).toBeLessThanOrEqual(3);
});

test('checking sends nothing until the licence is active, then reopens the last workspace', async ({ page }) => {
  const { seen } = await start(page, { lic: 'checking', bindings: [{ id: 'lib', label: 'Invoices' }], remembered: 'lib' });
  await open(page, 'invoice_manager');
  await expect(v(page).getByRole('button', { name: 'Choose a folder…' })).toBeVisible();
  expect(seen).toEqual([]);
  await page.evaluate(() => { window.__lic = 'active'; window.dispatchEvent(new Event('focus')); });
  await expect(v(page).locator('.ok-inv-profile')).toContainText('Harbour Studio');
  expect(await calls(page, 'invoice_library_reconnect')).toEqual([{ bindingId: 'lib' }]);
});

// Linux container gap, not yet diagnosed; the macOS CI job runs this test.
test('Purchase order opens a new purchase order once the workspace has loaded; a re-render keeps it', { tag: '@linux-gap' }, async ({ page }) => {
  const { seen } = await start(page, { bindings: [{ id: 'lib', label: 'Invoices' }], remembered: 'lib' });
  await palette(page, 'Purchase order');
  await expect(v(page).locator('#invoice-heading')).toHaveText('New purchase order');
  await expect(v(page).locator('.ok-inv-type')).toHaveValue('purchase_order');
  await expect(v(page).locator('.ok-inv-status')).toContainText('Choose a supplier to save this draft.');
  expect(await buttonCount(page)).toBeLessThanOrEqual(3);
  const loads = seen.length;
  // A licence re-check re-renders the page: the draft stays and nothing is reloaded.
  await page.evaluate(() => window.dispatchEvent(new Event('focus')));
  await page.waitForTimeout(300);
  await expect(v(page).locator('#invoice-heading')).toHaveText('New purchase order');
  expect(seen.slice(loads).filter(x => x.startsWith('GET /api/invoice-libraries/lib/'))).toEqual([]);
});

test('Amount in words writes the amount out as it is typed, and opens the invoice setting from a link', async ({ page }) => {
  await start(page, { bindings: [{ id: 'lib', label: 'Invoices' }], remembered: 'lib' });
  await palette(page, 'Amount in words');
  await v(page).getByLabel('Amount', { exact: true }).fill('1250.5');
  await v(page).getByLabel('Currency').selectOption('USD');
  await expect(v(page).locator('#tresult')).toContainText('One Thousand Two Hundred Fifty Dollars and Fifty Cents Only');
  await page.locator('#b-copy').click();
  await expect.poll(async () => (await calls(page, 'result_copy_text')).at(-1)?.text).toBe('One Thousand Two Hundred Fifty Dollars and Fifty Cents Only');
  await v(page).getByLabel('Amount', { exact: true }).fill('');
  await expect(v(page).locator('#tresult')).toContainText('Enter an amount such as 1250.00.');
  await v(page).getByText('Print it on my invoices…').click();
  await expect(v(page).getByLabel('Amount in words')).toBeVisible();
  await expect(v(page).getByLabel('Amount in words')).toBeFocused();
});

test('the API down shows 1.0.190’s error on the start card', async ({ page }) => {
  await start(page, { down: true });
  await open(page, 'invoice_manager');
  await expect(v(page).locator('.ok-invoice-error')).toContainText('The invoice service is unavailable.');
  await expect(v(page).getByRole('button', { name: 'Choose a folder…' })).toBeEnabled();
});

test('a long business name and many workspaces stay inside the window', async ({ page }) => {
  const long = 'Harbour Studio and Partners International Consulting Limited Liability Partnership '.repeat(2).trim();
  await start(page, { bindings: Array.from({ length: 12 }, (_, i) => ({ id: `w${i}`, label: `Invoices ${'x'.repeat(i * 6)}` })), businesses: [business(long)] });
  await open(page, 'invoice_manager');
  await expect(v(page).locator('#invoice-heading')).toHaveText('Open an invoice workspace');
  await expect(v(page).locator('.ok-inv-workspaces li')).toHaveCount(12);
  expect(await noHorizontalOverflow(page)).toBe(true);
  expect(await buttonCount(page)).toBeLessThanOrEqual(3);
});
