import { readFile } from 'node:fs/promises';
import { expect, test } from '@playwright/test';
import { routeAuthenticatedApi } from './authenticated-app.mjs';
import { buttonCount } from './catalogue-real.mjs';
import { goGroup, goTool, licenceRow } from './go-tool.mjs';

// The licence and shell behaviours of the released 1.0.190 page that the redesigned window had lost (the "Gaps" of
// docs/parity/test-migration/node-shell-settings-security.md and browser-shell-settings-system.md), in a real browser
// against the real catalogue. The shell is stubbed as in licence-parity.spec.mjs: `window.__lic` is the native state
// (`__licHang` makes the read never answer), every invoke is in `__calls`, listeners in `__listeners`.
const STATUS = { activation_id: 'dGWuTkBfdEVWjS4Qh39fJA', edition: 'paid', features: [], device_slots_used: 1, device_slots_allowed: 3, last_checked_epoch: Math.floor(Date.now() / 1000) - 60, offline_until_epoch: null, offline_capable: true, check_overdue: false };
// Exempt in src-tauri/src/license_gate.rs or answered before the gate; every other command is refused while not active.
const FREE = ['license_state', 'license_status', 'license_activate', 'license_deactivate', 'license_check_now', 'open_checkout_page', 'open_license_reset_page',
  'crash_notice_pending', 'support_ticket_updates', 'support_ticket_list', 'update_install_outcome', 'app_version', 'backend_state', 'officekit_quit', 'launcher_recent_tools'];
async function start(page, lic, { hang = false } = {}) {
  const problems = [], writes = [];
  page.on('pageerror', e => problems.push(`pageerror: ${e.message}`));
  page.on('console', m => { if (m.type() === 'error' && !/Failed to load resource/.test(m.text())) problems.push(`console: ${m.text()}`); });
  page.on('request', r => { const u = new URL(r.url()); if (u.pathname.startsWith('/api/') && r.method() !== 'GET') writes.push(`${r.method()} ${u.pathname}`); });
  await page.addInitScript(([lic, status, free, hang]) => {
    Object.assign(window, { __lic: lic, __licHang: hang, __status: status, __calls: [], __refused: [], __listeners: {} });
    const invoke = async (cmd, args) => {
      window.__calls.push([cmd, args === undefined ? null : JSON.parse(JSON.stringify(args))]);
      if (cmd === 'license_state') return window.__licHang ? new Promise(() => {}) : window.__lic;
      if (cmd === 'license_status') return window.__lic === 'active' ? window.__status : null;
      if (cmd === 'license_activate') { window.__lic = 'active'; return { ...window.__status }; }
      if (!free.includes(cmd) && window.__lic !== 'active') { window.__refused.push(cmd); throw 'license_required'; }
      return null;
    };
    window.__TAURI__ = { core: { invoke }, event: { listen: async (n, fn) => { window.__listeners[n] = fn; return () => {}; }, emit: async () => {} } };
  }, [lic, STATUS, FREE, hang]);
  await routeAuthenticatedApi(page);
  await page.goto('/');
  await expect(page.locator('#v-start')).toBeVisible();
  return { problems, writes };
}
const called = (page, cmd) => page.evaluate(c => window.__calls.filter(x => x[0] === c).length, cmd);
const activatePage = page => page.locator('#v-activate');
const lockLine = page => page.locator('#v-tool .freeline');
const notice = page => page.locator('#notice');
const setLic = (page, state) => page.evaluate(s => { window.__lic = s; window.__listeners['license-state-changed']({ payload: s }); }, state);
const REFUSAL = { status: 403, contentType: 'application/json', body: JSON.stringify({ error: { code: 'license_required', message: 'An active OfficeKit licence is required.' } }) };

test('a licence that went while the window was open: the API’s refusal makes the window read the state and lock at once', async ({ page }) => {
  const { problems } = await start(page, 'active');
  await goTool(page, 'pdf_merge');
  await expect(lockLine(page)).toHaveCount(0);
  // The shell has not announced it and no poll is due: only the refused request tells the window.
  await page.route('**/api/system/metrics', route => route.fulfill(REFUSAL));
  const before = await called(page, 'license_state');
  await page.evaluate(() => { window.__lic = 'revoked'; });
  expect(await page.evaluate(async () => (await fetch('/api/system/metrics')).status)).toBe(403);
  await expect.poll(() => called(page, 'license_state')).toBeGreaterThan(before);
  await expect(notice(page)).toContainText('This license is no longer active.');
  await expect(lockLine(page)).toContainText('Merge PDFs is part of the full version.');
  await expect(page.locator('#b-act')).toBeDisabled();
  // A native command the shell refuses does the same, and is not reported as a page error.
  const after = await called(page, 'license_state');
  await page.evaluate(() => { window.__lic = 'removed'; void window.__TAURI__.core.invoke('tray_stats_update', { text: '' }); });
  await expect.poll(() => called(page, 'license_state')).toBeGreaterThan(after);
  await expect(notice(page)).toContainText('This Mac was removed from your license.');
  await expect(page.locator('#toast.on')).toHaveCount(0);
  expect(await buttonCount(page)).toBeLessThanOrEqual(3);
  expect(problems.filter(p => !p.includes('403'))).toEqual([]);
});

test('while the licence is being checked the licence details offer no Buy now; it appears when the answer is that this Mac has no licence', async ({ page }) => {
  const { problems } = await start(page, 'checking');
  await expect(notice(page)).toHaveText('Checking your license.');
  await (await licenceRow(page)).locator('[data-act="licence"]').click();
  const sheet = page.locator('#sheet.on');
  await expect(sheet).toContainText('Checking your license…');
  await expect(sheet.locator('[data-act="buy"]')).toHaveCount(0);
  await expect(sheet).not.toContainText('Buy now');
  expect(await buttonCount(page)).toBeLessThanOrEqual(3);
  await setLic(page, 'locked');
  await expect(sheet.locator('[data-act="buy"]')).toHaveText('Buy now ↗');
  expect(await buttonCount(page)).toBeLessThanOrEqual(3);
  // …and it goes again for a Mac that turns out to be activated.
  await setLic(page, 'active');
  await expect(sheet.locator('h2')).toHaveText('OfficeKit is activated');
  await expect(sheet.locator('[data-act="buy"]')).toHaveCount(0);
  expect(problems).toEqual([]);
});

const PDF = await readFile(new URL('../tests/fixtures/pdf-protect-source.pdf', import.meta.url));
const twoPdfs = ['a.pdf', 'b.pdf'].map(name => ({ name, mimeType: 'application/pdf', buffer: PDF }));
async function chooseTwoPdfs(page) {
  const chooser = page.waitForEvent('filechooser');
  await page.locator('#v-tool [data-tact="choose"]').click();
  await (await chooser).setFiles(twoPdfs);
  await expect(page.locator('#v-tool .frow')).toHaveCount(2);
}

for (const [how, options] of [['the shell keeps answering checking', {}], ['the shell never answers', { hang: true }]]) {
  test(`a licence check that never finishes (${how}): a press waits about 5 s, then the Activate page opens and nothing paid ran`, async ({ page }) => {
    const { problems, writes } = await start(page, 'checking', options);
    await expect(notice(page)).toHaveText('Checking your license.');
    await goTool(page, 'pdf_merge');
    await chooseTwoPdfs(page);
    const pressed = Date.now();
    await page.locator('#b-act').click();
    // It waits first: no Activate page straight away.
    await page.waitForTimeout(1500);
    await expect(activatePage(page)).toBeHidden();
    // …and then answers the press instead of waiting for ever.
    await expect(activatePage(page)).toBeVisible({ timeout: 9000 });
    expect(Date.now() - pressed).toBeGreaterThanOrEqual(4500);
    await expect(activatePage(page).locator('.unlockfor')).toContainText('Merge PDFs');
    await expect(activatePage(page).locator('#a-email')).toBeVisible();
    await expect(activatePage(page).locator('[data-act="buy"]')).toBeHidden();
    expect(await buttonCount(page)).toBe(1);
    expect(writes).toEqual([]); // the merge never reached the local API
    expect(problems).toEqual([]);
  });
}

// Linux container gap, not yet diagnosed; the macOS CI job runs this test.
test('the notice is a polite live region: a screen reader is told when it appears, and not again on every re-read', { tag: '@linux-gap' }, async ({ page }) => {
  const { problems } = await start(page, 'active');
  await expect(notice(page)).toBeHidden();
  await expect(notice(page)).toHaveAttribute('role', 'status');
  await expect(notice(page)).toHaveAttribute('aria-live', 'polite');
  expect(await notice(page).evaluate(n => n.childNodes.length)).toBe(0); // hidden means empty, so its return is announced
  // What assistive technology hears is what is added to the region: count it.
  await page.evaluate(() => {
    window.__told = 0;
    new MutationObserver(records => { window.__told += records.filter(r => r.type !== 'attributes' && (r.addedNodes.length || r.type === 'characterData')).length; })
      .observe(document.querySelector('#notice'), { childList: true, characterData: true, subtree: true });
  });
  const told = () => page.evaluate(() => window.__told);
  const reRead = async () => {
    const before = await called(page, 'license_status');
    await page.evaluate(() => window.dispatchEvent(new Event('focus')));
    await expect.poll(() => called(page, 'license_status')).toBeGreaterThan(before);
  };
  // The licence enters its last week: the strip appears, once.
  await page.evaluate(() => { window.__status = { ...window.__status, check_overdue: true, offline_until_epoch: Math.floor(Date.now() / 1000) + 3 * 86400 }; });
  await reRead();
  await expect(notice(page)).toContainText('Connect to the internet within 7 days.');
  expect(await told()).toBe(1);
  for (let i = 0; i < 3; i++) await reRead();
  await expect(notice(page)).toContainText('Connect to the internet within 7 days.');
  expect(await told(), 'three more reads of the same strip add nothing to the region').toBe(1);
  // A different notice is told.
  await setLic(page, 'revoked');
  await expect(notice(page)).toContainText('This license is no longer active.');
  expect(await told()).toBe(2);
  await page.evaluate(() => window.dispatchEvent(new Event('focus')));
  await page.waitForTimeout(300);
  expect(await told()).toBe(2);
  expect(await notice(page).locator('button').count()).toBe(0);
  expect(await buttonCount(page)).toBeLessThanOrEqual(3);
  expect(problems).toEqual([]);
});

test('the purchase email loses its invalid mark as soon as it is typed in again', async ({ page }) => {
  const { problems } = await start(page, 'locked');
  await page.locator('#v-start .deal [data-act="activate"]').click();
  const email = page.locator('#a-email'), key = page.locator('#a-key');
  await email.fill('buyer@');
  await key.fill('OKIT-SECRET-KEY-1234');
  await page.locator('#a-go').click();
  await expect(page.locator('#amsg')).toHaveText('Enter the email you purchased with to continue.');
  await expect(email).toHaveAttribute('aria-invalid', 'true');
  await expect(email).toBeFocused();
  // Typing in the key leaves the email marked; one key in the email clears it, before any new submit.
  await key.pressSequentially('5');
  await expect(email).toHaveAttribute('aria-invalid', 'true');
  await email.pressSequentially('e');
  await expect(email).not.toHaveAttribute('aria-invalid');
  await expect(page.locator('#amsg')).toHaveText('Enter the email you purchased with to continue.');
  expect(await called(page, 'license_activate')).toBe(0);
  expect(await buttonCount(page)).toBe(1);
  expect(problems).toEqual([]);
});

test('Shrink or convert media without a key: Check link asks to activate and sends nothing; once activated the link is checked', async ({ page }) => {
  const { problems, writes } = await start(page, 'locked');
  const previews = [];
  await page.route('**/api/media-import-previews', route => { previews.push(route.request().postDataJSON()); return route.fulfill({ json: { importId: 'imp1', host: 'example.org', contentType: 'image/webp', sizeBytes: 2000000, expiresInSeconds: 300 } }); });
  await goTool(page, 'media_toolkit');
  await expect(lockLine(page)).toContainText('Shrink or convert media is part of the full version.');
  const tool = page.locator('#v-tool');
  await tool.locator('details.mt-link summary').click();
  await tool.getByLabel('Public HTTPS media link').fill('https://example.org/photo.webp');
  await expect(tool.locator('[data-fi="check"]')).toHaveText('Check link');
  await tool.locator('[data-fi="check"]').click();
  // Held: the Activate page names the tool (as Choose files does), and the typed address never left the window.
  await expect(activatePage(page)).toBeVisible();
  await expect(activatePage(page).locator('.unlockfor')).toContainText('Media Toolkit');
  expect(previews).toEqual([]);
  expect(writes).toEqual([]);
  expect(await buttonCount(page)).toBe(1);
  // The keyboard path is held the same way (the link section is still open, with the address in it).
  await goTool(page, 'media_toolkit');
  await expect(tool.getByLabel('Public HTTPS media link')).toHaveValue('https://example.org/photo.webp');
  await tool.locator('[data-fi="check"]').focus();
  await page.keyboard.press('Enter');
  await expect(activatePage(page)).toBeVisible();
  expect(previews).toEqual([]);
  // After activating, Continue goes back to the tool and checks the link that was typed.
  await page.locator('#a-email').fill('buyer@example.com');
  await page.locator('#a-key').fill('OKIT-SECRET-KEY-1234');
  await page.locator('#a-go').click();
  await activatePage(page).getByRole('button', { name: /Continue/ }).click();
  await expect.poll(() => previews).toEqual([{ url: 'https://example.org/photo.webp' }]);
  await expect(tool).toContainText('link from example.org, fetched when you prepare');
  await expect(lockLine(page)).toHaveCount(0);
  expect(await buttonCount(page)).toBeLessThanOrEqual(3);
  expect(problems).toEqual([]);
});

test('while the licence is being checked no paid tool says it needs a key; the marks appear when the answer is that this Mac has none', async ({ page }) => {
  const { problems, writes } = await start(page, 'checking');
  await expect(notice(page)).toHaveText('Checking your license.');
  const groupLine = page.locator('#wall .nl-wh p');
  const searchRow = async () => {
    await page.keyboard.press('Meta+k');
    await page.locator('#pin').fill('merge pdf');
    return page.locator('#presults .res', { has: page.locator('b', { hasText: /^Merge PDFs$/ }) });
  };
  // The group, the tiles and the search row carry no mark.
  await goGroup(page, 'PDF');
  await expect(page.locator('#v-tools .tl[data-tool="pdf_merge"]')).toBeVisible();
  await expect(groupLine).toHaveCount(0);
  await expect(page.locator('#v-tools [aria-label="Needs a key"]')).toHaveCount(0);
  await expect((await searchRow()).locator('span.g')).not.toHaveText('Needs a key');
  await page.keyboard.press('Escape');
  // The tool page has no lock line and its status does not ask to activate.
  await goTool(page, 'pdf_merge');
  await expect(page.locator('#v-tool [data-tact="choose"]')).toBeVisible();
  await expect(lockLine(page)).toHaveCount(0);
  await expect(page.locator('#status')).not.toContainText('Activate');
  await expect(page.locator('#status')).not.toContainText('full version');
  expect(await buttonCount(page)).toBeLessThanOrEqual(3);
  // It is still held: running it waits for the answer and nothing is sent.
  await chooseTwoPdfs(page);
  await page.locator('#b-act').click();
  await expect(activatePage(page)).toBeHidden();
  expect(writes).toEqual([]);
  // The answer: no licence. The held press goes to Activate, and every mark is there.
  await setLic(page, 'locked');
  await expect(activatePage(page)).toBeVisible();
  await goTool(page, 'pdf_merge');
  await expect(lockLine(page)).toContainText('Merge PDFs is part of the full version.');
  await expect(page.locator('#status')).toHaveText('Activate to merge PDFs');
  await goGroup(page, 'PDF');
  await expect(groupLine).toHaveText('These need a key. Open any to look.');
  await expect((await searchRow()).locator('span.g')).toHaveText('Needs a key');
  expect(writes).toEqual([]);
  expect(problems).toEqual([]);
});

// No control on screen opens the License page today (ui/proto/main.js `unlockpage` has no caller): it is opened the way
// a link to it would.
const licencePage = page => page.evaluate(() => { const b = Object.assign(document.createElement('button'), { hidden: true }); b.dataset.act = 'unlockpage'; document.querySelector('#win').append(b); b.click(); b.remove(); });
test('the License page offers no Buy now to an activated Mac; it appears if the licence is revoked while the page is open', async ({ page }) => {
  const { problems } = await start(page, 'active');
  await licencePage(page);
  const v = page.locator('#v-unlock');
  await expect(v.locator('h1')).toHaveText('Your OfficeKit license');
  await expect(v.locator('[data-act="buy"]')).toHaveCount(0);
  await expect(v).not.toContainText('Buy now');
  await expect(v.getByRole('button', { name: 'Activate a license key' })).toBeVisible();
  expect(await buttonCount(page)).toBeLessThanOrEqual(3);
  await setLic(page, 'revoked');
  await expect(v.getByRole('button', { name: 'Buy now ↗' })).toBeVisible();
  expect(await buttonCount(page)).toBeLessThanOrEqual(3);
  await v.getByRole('button', { name: 'Buy now ↗' }).click();
  await expect.poll(() => called(page, 'open_checkout_page')).toBe(1);
  await setLic(page, 'active');
  await expect(v.locator('[data-act="buy"]')).toHaveCount(0);
  expect(problems).toEqual([]);
});
