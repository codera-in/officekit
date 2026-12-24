import { readFile } from 'node:fs/promises';
import { expect, test } from '@playwright/test';
import { routeAuthenticatedApi } from './authenticated-app.mjs';
import { buttonCount } from './catalogue-real.mjs';
import { goGroup, goTool, licenceRow } from './go-tool.mjs';

// The licence gate in a real browser, against the real catalogue (the old page's versions were
// legacy/ui-tests/locked-app.spec.mjs, licensing-screen.spec.mjs and private-beta.spec.mjs). The redesign lets a Mac
// without a key open any tool to look; what is held is the action. So each test presses the action and checks that
// the Activate page comes, that no paid native command was sent, and that nothing was written to the local API.
// The shell is stubbed: `window.__lic` is the native state, every invoke is in `__calls`, listeners in `__listeners`.
const STATUS = { activation_id: 'dGWuTkBfdEVWjS4Qh39fJA', edition: 'paid', features: [], device_slots_used: 1, device_slots_allowed: 3, last_checked_epoch: Math.floor(Date.now() / 1000) - 60, offline_until_epoch: null, offline_capable: true, check_overdue: false };
// Exempt in src-tauri/src/license_gate.rs or answered before the gate; every other command is refused while not active.
const FREE = ['license_state', 'license_status', 'license_activate', 'license_deactivate', 'license_check_now', 'open_checkout_page', 'open_license_reset_page',
  'crash_notice_pending', 'support_ticket_updates', 'support_ticket_list', 'update_install_outcome', 'app_version', 'backend_state', 'officekit_quit', 'launcher_recent_tools'];
async function start(page, lic, { api } = {}) {
  const problems = [], writes = [];
  page.on('pageerror', e => problems.push(`pageerror: ${e.message}`));
  page.on('console', m => { if (m.type() === 'error' && !/Failed to load resource/.test(m.text())) problems.push(`console: ${m.text()}`); });
  page.on('request', r => { const u = new URL(r.url()); if (u.pathname.startsWith('/api/') && r.method() !== 'GET') writes.push(`${r.method()} ${u.pathname}`); });
  await page.addInitScript(([lic, status, free]) => {
    Object.assign(window, { __lic: lic, __status: status, __calls: [], __refused: [], __listeners: {} });
    const invoke = async (cmd, args) => {
      window.__calls.push([cmd, args === undefined ? null : JSON.parse(JSON.stringify(args))]);
      if (cmd === 'license_state') return window.__lic;
      if (cmd === 'license_status') return window.__lic === 'active' ? window.__status : null;
      if (cmd === 'license_activate') { window.__lic = 'active'; return { ...window.__status }; }
      if (!free.includes(cmd) && window.__lic !== 'active') { window.__refused.push(cmd); throw 'license_required'; }
      return null;
    };
    window.__TAURI__ = { core: { invoke }, event: { listen: async (n, fn) => { window.__listeners[n] = fn; return () => {}; }, emit: async () => {} } };
  }, [lic, STATUS, FREE]);
  if (api) await api(page); else await routeAuthenticatedApi(page);
  await page.goto('/');
  await expect(page.locator('#v-start')).toBeVisible();
  return { problems, writes };
}
const called = (page, cmd) => page.evaluate(c => window.__calls.filter(x => x[0] === c).map(x => x[1]), cmd);
const activatePage = page => page.locator('#v-activate');
const waitsFor = page => page.locator('#v-activate .unlockfor');
const lockLine = page => page.locator('#v-tool .freeline');
const fire = (page, name, payload) => page.evaluate(([n, p]) => window.__listeners[n]({ payload: p }), [name, payload]);
const setLic = (page, state) => page.evaluate(s => { window.__lic = s; window.__listeners['license-state-changed']({ payload: s }); }, state);
// The paid native commands sent since a count taken earlier (launch sends some before the state is known).
const sentSince = async (page, since) => (await page.evaluate(() => window.__calls.map(c => c[0]))).slice(since).filter(c => !FREE.includes(c));
const sentCount = page => page.evaluate(() => window.__calls.length);
const PDF = await readFile(new URL('../tests/fixtures/pdf-protect-source.pdf', import.meta.url));
const twoPdfs = ['a.pdf', 'b.pdf'].map(name => ({ name, mimeType: 'application/pdf', buffer: PDF }));
async function chooseTwoPdfs(page) {
  const chooser = page.waitForEvent('filechooser');
  await page.locator('#v-tool [data-tact="choose"]').click();
  await (await chooser).setFiles(twoPdfs);
  await expect(page.locator('#v-tool .frow')).toHaveCount(2);
}

test('a Mac without a key: a paid tool opens to look at, and running it goes to Activate, by button and by ⌘↩', async ({ page }) => {
  const { problems, writes } = await start(page, 'locked');
  // The group says once that its tools need a key; a free group says nothing.
  await goGroup(page, 'PDF');
  await expect(page.locator('#wall .nl-wh p')).toHaveText('These need a key. Open any to look.');
  await goGroup(page, 'Money & numbers');
  await expect(page.locator('#wall .nl-wh p')).toHaveCount(0);
  // Keyboard path: Return on the focused tile opens the tool to look at.
  await goGroup(page, 'PDF');
  await page.locator('#v-tools .tl[data-tool="pdf_merge"]').focus();
  await page.keyboard.press('Enter');
  await expect(lockLine(page)).toHaveText('Merge PDFs is part of the full version. Look around freely; running it asks you to activate.Activate');
  await expect(page.locator('#status')).toHaveText('Activate to merge PDFs');
  await expect(page.locator('#b-act')).toBeDisabled();
  expect(await buttonCount(page)).toBeLessThanOrEqual(3);
  // Files can be chosen to look at; the status still says Activate.
  const before = await sentCount(page);
  await chooseTwoPdfs(page);
  await expect(page.locator('#status')).toHaveText('Activate to merge PDFs');
  // Running is the action: it asks to activate and names the tool. Nothing reaches the API or the shell.
  await page.locator('#b-act').click();
  await expect(activatePage(page).locator('h1')).toHaveText('Activate OfficeKit');
  await expect(waitsFor(page)).toHaveText('Merge PDFs opens as soon as you’re done.');
  await expect(page.locator('#a-email')).toBeFocused();
  expect(await buttonCount(page)).toBeLessThanOrEqual(3);
  await page.locator('#backbtn').click();
  await expect(lockLine(page)).toBeVisible();
  await page.keyboard.press('Meta+Enter');
  await expect(activatePage(page)).toBeVisible();
  await page.locator('#backbtn').click();
  // The lock line's own Activate link asks too.
  await lockLine(page).locator('[data-act="activate"]').click();
  await expect(activatePage(page)).toBeVisible();
  expect(await sentSince(page, before)).toEqual([]);
  expect(writes).toEqual([]);
  // A free tool has no lock line and runs.
  await goTool(page, 'loan_emi');
  await expect(page.locator('#tresult tbody tr').first()).toBeVisible();
  await expect(lockLine(page)).toHaveCount(0);
  await expect(activatePage(page)).toBeHidden();
  expect(writes.filter(w => !w.includes('/api/calculator/'))).toEqual([]);
  expect(problems).toEqual([]);
});

test('a Mac without a key: activating from a held action sends the email and key to the shell and returns to the tool', async ({ page }) => {
  const { writes } = await start(page, 'locked');
  await goTool(page, 'pdf_merge');
  await chooseTwoPdfs(page);
  await page.locator('#b-act').click();
  await expect(waitsFor(page)).toContainText('Merge PDFs');
  expect(writes).toEqual([]);
  await page.locator('#a-email').fill('buyer@example.com');
  await page.locator('#a-key').fill('OKIT-SECRET-KEY-1234');
  await page.locator('#a-go').click();
  await expect.poll(() => called(page, 'license_activate')).toEqual([{ email: 'buyer@example.com', licenseKey: 'OKIT-SECRET-KEY-1234' }]);
  await expect(page.locator('#getkey')).toBeHidden();
  await page.locator('#v-activate').getByRole('button', { name: /Continue/ }).click();
  await expect(page.locator('#crumbs')).toContainText('Merge');
  await expect(lockLine(page)).toHaveCount(0);
});

test('search on a Mac without a key marks paid tools Needs a key and free ones not; a paid result opens only to look', async ({ page }) => {
  const { problems, writes } = await start(page, 'locked');
  await page.keyboard.press('Meta+k');
  await page.locator('#pin').fill('merge pdf');
  const paid = page.locator('#presults .res', { has: page.locator('b', { hasText: /^Merge PDFs$/ }) });
  await expect(paid.locator('span.g')).toHaveText('Needs a key');
  await page.locator('#pin').fill('loan');
  const free = page.locator('#presults .res', { has: page.locator('b', { hasText: /^Loan payments$/ }) });
  await expect(free).toBeVisible();
  await expect(free.locator('span.g')).not.toHaveText('Needs a key');
  await page.locator('#pin').fill('merge pdf');
  const before = await sentCount(page);
  await paid.click();
  await expect(page.locator('#pal.on')).toHaveCount(0);
  await expect(lockLine(page)).toContainText('Merge PDFs is part of the full version.');
  await expect(page.locator('#b-act')).toBeDisabled();
  expect(await sentSince(page, before)).toEqual([]);
  expect(writes).toEqual([]);
  expect(problems).toEqual([]);
});

test('a deep link from the launcher on a Mac without a key opens the tool to look at, never to run', async ({ page }) => {
  const { writes } = await start(page, 'locked');
  await expect(page.locator('#nav [data-cat]').first()).toBeAttached();
  for (const [id, name] of [['pdf_merge', 'Merge PDFs'], ['clipboard_manager', 'Clipboard and snippets'], ['media_toolkit', 'Shrink or convert media']]) {
    await fire(page, 'launcher-open-tool', { toolId: id });
    await expect(lockLine(page), id).toContainText(`${name} is part of the full version.`);
    await expect(activatePage(page)).toBeHidden();
  }
  expect(writes).toEqual([]);
  // A free one opens and works.
  await fire(page, 'launcher-open-tool', { toolId: 'loan_emi' });
  await expect(page.locator('#tresult tbody tr').first()).toBeVisible();
  await expect(lockLine(page)).toHaveCount(0);
});

test('the image editor and the PDF editor without a key: choosing a file asks to activate and nothing is read', async ({ page }) => {
  const { problems, writes } = await start(page, 'locked');
  await expect(page.locator('#nav [data-cat]').first()).toBeAttached();
  let choosers = 0;
  page.on('filechooser', () => { choosers += 1; });
  await fire(page, 'launcher-open-tool', { toolId: 'screenshot_editor' });
  await expect(page.locator('#screenshot-select-button')).toBeVisible();
  const before = await sentCount(page);
  await page.locator('#screenshot-select-button').click();
  await expect(waitsFor(page)).toHaveText('Image editor opens as soon as you’re done.');
  await fire(page, 'launcher-open-tool', { toolId: 'screenshot_editor' });
  await page.locator('#screenshot-capture-button').click();
  await expect(activatePage(page)).toBeVisible();
  expect(await called(page, 'screenshot_capture')).toEqual([]);
  await fire(page, 'launcher-open-tool', { toolId: 'pdf_editor' });
  await expect(page.locator('#v-tool .drop .btn').first()).toBeVisible();
  await page.locator('#v-tool .drop .btn').first().click();
  await expect(waitsFor(page)).toHaveText('PDF editor opens as soon as you’re done.');
  expect(choosers).toBe(0);
  expect(await sentSince(page, before)).toEqual([]);
  expect(writes).toEqual([]);
  expect(problems).toEqual([]);
});

test('Clipboard and snippets without a key is held like the other paid tools: New snippet asks to activate', async ({ page }) => {
  const { problems, writes } = await start(page, 'locked');
  await goTool(page, 'clipboard_manager');
  await expect(lockLine(page)).toContainText('Clipboard and snippets is part of the full version.');
  const before = await sentCount(page);
  await page.locator('#v-tool [data-pgm2="new"]').click();
  await expect(activatePage(page)).toBeVisible();
  expect(await sentSince(page, before)).toEqual([]);
  expect(writes).toEqual([]);
  expect(problems).toEqual([]);
});

test('Shrink or convert media without a key: choosing files asks to activate', async ({ page }) => {
  const { problems, writes } = await start(page, 'locked');
  await goTool(page, 'media_toolkit');
  await expect(lockLine(page)).toContainText('Shrink or convert media is part of the full version.');
  const before = await sentCount(page);
  await page.locator('#v-tool [data-fi="choose"]').click();
  await expect(activatePage(page)).toBeVisible();
  // (Check link is not held by the window today: docs/parity/test-migration/browser-shell-settings-system.md, Gaps.)
  expect(await sentSince(page, before)).toEqual([]);
  expect(writes).toEqual([]);
  // A free text tool next to it still opens with no lock line.
  await goTool(page, 'url_codec');
  await expect(page.locator('#v-tool > *').first()).toBeVisible();
  await expect(lockLine(page)).toHaveCount(0);
  await expect(activatePage(page)).toBeHidden();
  expect(problems).toEqual([]);
});

for (const state of ['expired', 'revoked', 'removed']) {
  test(`${state}: paid tools stay held, free tools stay usable, and the ? menu offers no update`, async ({ page }) => {
    const { problems, writes } = await start(page, state);
    await expect(page.locator('#notice .btn')).toHaveCount(0); // the notice adds no button of its own
    await goGroup(page, 'PDF');
    await expect(page.locator('#wall .nl-wh p')).toHaveText('These need a key. Open any to look.');
    await goTool(page, 'pdf_merge');
    await expect(lockLine(page)).toBeVisible();
    await chooseTwoPdfs(page);
    await page.locator('#b-act').click();
    await expect(activatePage(page)).toBeVisible();
    expect(writes).toEqual([]);
    await page.locator('#helpbtn').click();
    await expect(page.locator('#helpmenu')).toHaveClass(/on/);
    await expect(page.locator('#helpmenu [data-act="update"]')).toHaveCount(0);
    await expect(page.locator('#helpmenu')).not.toContainText('Check for updates');
    await page.keyboard.press('Escape');
    await goTool(page, 'loan_emi');
    await expect(page.locator('#tresult tbody tr').first()).toBeVisible();
    expect(writes.filter(w => !w.includes('/api/calculator/'))).toEqual([]);
    expect(problems).toEqual([]);
  });
}

test('while the licence is being checked a held action waits; the answer then asks to activate, or lets it through', async ({ page }) => {
  const { writes } = await start(page, 'checking');
  await expect(page.locator('#notice')).toHaveText('Checking your license.');
  await expect(page.locator('#notice .btn')).toHaveCount(0);
  await page.locator('.tbar [data-nav="tools"]').click();
  await expect(page.locator('#getkey')).toBeHidden();
  // A held action waits for the answer: no Activate page yet, and nothing sent.
  await goTool(page, 'pdf_merge');
  await chooseTwoPdfs(page);
  await page.locator('#b-act').click();
  await expect(page.locator('#v-tool')).toBeVisible();
  await expect(activatePage(page)).toBeHidden();
  expect(writes).toEqual([]);
  await setLic(page, 'locked');
  await expect(activatePage(page)).toBeVisible();
  await expect(waitsFor(page)).toContainText('Merge PDFs');
  expect(writes).toEqual([]);
  await page.locator('.tbar [data-nav="tools"]').click();
  await expect(page.locator('#getkey')).toHaveText('Get a key');
  // Checking again, then active: the lock line goes and the Activate page never shows.
  await setLic(page, 'checking');
  await goTool(page, 'media_toolkit');
  await page.locator('#v-tool [data-fi="choose"]').click();
  await expect(activatePage(page)).toBeHidden();
  await setLic(page, 'active');
  await expect(lockLine(page)).toHaveCount(0);
  await expect(activatePage(page)).toBeHidden();
  await expect(page.locator('#notice')).toBeHidden();
});

test('an activated Mac: nothing is held, nothing is marked, and no Buy is offered anywhere', async ({ page }) => {
  const { problems, writes } = await start(page, 'active');
  await expect(page.locator('#notice')).toBeHidden();
  await expect(page.locator('#v-start .deal')).toHaveCount(0);
  await expect(page.locator('#v-start [data-act="buy"]')).toHaveCount(0);
  await goGroup(page, 'PDF');
  await expect(page.locator('#wall .nl-wh p')).toHaveCount(0);
  await page.keyboard.press('Meta+k');
  await page.locator('#pin').fill('merge pdf');
  await expect(page.locator('#presults .res').first()).toBeVisible();
  await expect(page.locator('#presults')).not.toContainText('Needs a key');
  await page.keyboard.press('Escape');
  await goTool(page, 'pdf_merge');
  await expect(lockLine(page)).toHaveCount(0);
  await chooseTwoPdfs(page);
  await expect(page.locator('#b-act')).toBeEnabled();
  await page.locator('#b-act').click();
  await expect.poll(() => writes.some(w => w.startsWith('POST /api/pdf'))).toBe(true);
  await expect(activatePage(page)).toBeHidden();
  // License details: no Buy now, at most three buttons.
  await (await licenceRow(page)).locator('[data-act="licence"]').click();
  await expect(page.locator('#sheet.on h2')).toHaveText('OfficeKit is activated');
  await expect(page.locator('#sheet.on [data-act="buy"]')).toHaveCount(0);
  await expect(page.locator('#sheet.on')).toContainText("This Mac is licensed. OfficeKit checks your license once a week when you’re online, and keeps working offline for up to 60 days between checks.");
  expect(await buttonCount(page)).toBeLessThanOrEqual(3);
  expect(await page.evaluate(() => window.__refused)).toEqual([]);
  expect(problems).toEqual([]);
});

test('locking and unlocking while open move the notice, the pill and the held action both ways', async ({ page }) => {
  const { writes } = await start(page, 'active');
  await goTool(page, 'media_toolkit');
  await expect(lockLine(page)).toHaveCount(0);
  await setLic(page, 'revoked');
  await expect(page.locator('#notice')).toContainText('This license is no longer active.');
  await expect(page.locator('#pg-pill[data-act="activate"]')).toBeVisible();
  await goTool(page, 'media_toolkit');
  await expect(lockLine(page)).toBeVisible();
  await page.locator('#v-tool [data-fi="choose"]').click();
  await expect(activatePage(page)).toBeVisible();
  expect(await called(page, 'file_selection_open')).toEqual([]);
  await setLic(page, 'active');
  await expect(page.locator('#notice')).toBeHidden();
  await expect(page.locator('#pg-pill')).toBeHidden();
  await goTool(page, 'media_toolkit');
  await expect(lockLine(page)).toHaveCount(0);
  await page.locator('#v-tool [data-fi="choose"]').click();
  await expect.poll(() => called(page, 'file_selection_open').then(c => c.length)).toBe(1);
  await expect(activatePage(page)).toBeHidden();
  expect(writes).toEqual([]);
});

test('the last-week strip goes once a check succeeds again, with no reload', async ({ page }) => {
  const now = Math.floor(Date.now() / 1000);
  await start(page, 'active');
  await page.evaluate(([s, now]) => { window.__status = { ...s, check_overdue: true, offline_until_epoch: now + 3 * 86400, last_checked_epoch: now - 57 * 86400 }; window.dispatchEvent(new Event('focus')); }, [STATUS, now]);
  await expect(page.locator('#notice')).toContainText('Connect to the internet within 7 days.');
  await expect(page.locator('#notice .btn')).toHaveCount(0);
  await page.evaluate(([s, now]) => { window.__status = { ...s, check_overdue: false, offline_until_epoch: now + 60 * 86400, last_checked_epoch: now }; window.dispatchEvent(new Event('focus')); }, [STATUS, now]);
  await expect(page.locator('#notice')).toBeHidden();
});

test('removing this Mac sends nothing until the email and the key are both typed, and Cancel drops what was typed', async ({ page }) => {
  await start(page, 'active');
  const openDeactivate = async () => {
    await (await licenceRow(page)).locator('[data-act="licence"]').click();
    await page.locator('#sheet.on [data-act="deactivate"]').click();
    await expect(page.locator('#sheet.on h2')).toHaveText('Deactivate OfficeKit on this Mac?');
  };
  await openDeactivate();
  expect(await buttonCount(page)).toBeLessThanOrEqual(3);
  await page.locator('#d-go').click();
  await expect(page.locator('#dmsg')).toHaveText('Enter the email you purchased with to continue.');
  await page.locator('#d-email').fill('buyer@example.com');
  await page.locator('#d-go').click();
  await expect(page.locator('#dmsg')).toHaveText('Enter your license key to continue.');
  await page.locator('#d-key').fill('OK1.reference.secret');
  expect(await called(page, 'license_deactivate')).toEqual([]);
  // Cancel closes it with the Mac still activated; what was typed is gone the next time.
  await page.locator('#sheet.on').getByRole('button', { name: 'Cancel' }).click();
  await expect(page.locator('#sheet.on')).toHaveCount(0);
  await expect(await licenceRow(page)).toContainText('Activated');
  await openDeactivate();
  await expect(page.locator('#d-email')).toHaveValue('');
  await expect(page.locator('#d-key')).toHaveValue('');
  expect(await called(page, 'license_deactivate')).toEqual([]);
});

// The License page (the old page's Pricing tab). Nothing on screen leads to it today, so it is opened as its own action is.
const licencePage = page => page.evaluate(() => { const b = Object.assign(document.createElement('button'), { hidden: true }); b.dataset.act = 'unlockpage'; document.querySelector('#win').append(b); b.click(); b.remove(); });
test('the License page offers checkout and a key, within three buttons; Buy asks the shell and the window does not move', async ({ page }) => {
  const { problems } = await start(page, 'locked');
  await licencePage(page);
  const v = page.locator('#v-unlock');
  await expect(v.locator('h1')).toHaveText('Your OfficeKit license');
  await expect(v).toContainText('Buy a license on officekit.app, or activate a key you already have.');
  expect(await buttonCount(page)).toBeLessThanOrEqual(3);
  const where = page.url();
  await v.getByRole('button', { name: 'Buy now ↗' }).click();
  await expect.poll(() => called(page, 'open_checkout_page').then(c => c.length)).toBe(1);
  expect(page.url()).toBe(where);
  await expect(page.locator('#toast.on')).toHaveCount(0);
  await v.getByRole('button', { name: 'Activate a license key' }).click();
  await expect(activatePage(page).locator('h1')).toHaveText('Activate OfficeKit');
  // The Activate page's own Buy now is a link in its text: one button on the page, and it asks the shell too.
  await expect(activatePage(page).locator('.afoot')).toContainText('No license key yet?');
  const at = page.url();
  await activatePage(page).locator('.afoot [data-act="buy"]').click();
  await expect.poll(() => called(page, 'open_checkout_page').then(c => c.length)).toBe(2);
  expect(page.url()).toBe(at);
  await expect(activatePage(page)).toBeVisible();
  expect(await buttonCount(page)).toBe(1);
  expect(problems).toEqual([]);
});

test('with the local API down nothing is listed and nothing can be opened, by a press or by the launcher', async ({ page }) => {
  const paths = [];
  await start(page, 'locked', { api: page => page.route('**/api/**', route => { paths.push(new URL(route.request().url()).pathname); return route.fulfill({ status: 503, contentType: 'application/json', body: '{"detail":"Unavailable"}' }); }) });
  await page.locator('.tbar [data-nav="tools"]').click();
  await expect(page.locator('#v-tools')).toBeVisible();
  await expect(page.locator('#v-tools .tl')).toHaveCount(0);
  await expect(page.locator('#nav [data-cat]')).toHaveCount(0);
  for (const id of ['loan_emi', 'pdf_merge']) {
    await page.evaluate(tool => { const b = Object.assign(document.createElement('button'), { hidden: true }); b.dataset.tool = tool; document.querySelector('#win').append(b); b.click(); b.remove(); }, id);
    await fire(page, 'launcher-open-tool', { toolId: id });
  }
  await expect(page.locator('#v-tool')).toBeHidden();
  await expect(page.locator('#v-tool')).toBeEmpty();
  expect(paths).toContain('/api/release');
  expect(paths.filter(p => !['/api/release', '/api/tools/search', '/api/communications/banner'].includes(p) && !p.startsWith('/api/system/') && !p.startsWith('/api/storage-scans/'))).toEqual([]);
});
