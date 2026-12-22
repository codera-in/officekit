import { licenceRow } from './go-tool.mjs';
import { expect, test } from '@playwright/test';
import { buttonCount, openApp, serveCatalogue } from './catalogue-real.mjs';

// The licence (plan 2026-12-20-redesign-phase-g-setup-licence-help, G1): activation, Check now, License details and
// removing this Mac go through 1.0.190's native commands with its messages. The shell is stubbed: no licence server and
// no Keychain are ever reached. window.__lic is the native state; __act / __deact / __check / __status say what the
// licence commands answer; every invoke is logged in __calls.
const KEY = 'OKIT-SECRET-KEY-1234';
const STATUS = { activation_id: 'dGWuTkBfdEVWjS4Qh39fJA', edition: 'paid', features: [], device_slots_used: 2, device_slots_allowed: 3, last_checked_epoch: Math.floor(Date.now() / 1000) - 60, offline_until_epoch: null, offline_capable: true, check_overdue: false };
async function shell(page, lic, { delay = 0, status = STATUS, release } = {}) {
  await page.addInitScript(([lic, delay, status]) => {
    Object.assign(window, { __lic: lic, __calls: [], __listeners: {}, __status: status, __act: null, __deact: null, __check: null });
    const exempt = new Set(['license_state', 'license_status', 'license_activate', 'license_deactivate', 'license_check_now', 'open_checkout_page', 'open_license_reset_page', 'support_ticket_updates', 'crash_notice_pending', 'update_install_outcome', 'app_version']);
    const invoke = async (cmd, args) => {
      window.__calls.push([cmd, args === undefined ? null : JSON.parse(JSON.stringify(args))]);
      if (cmd === 'license_state') { if (delay) await new Promise(r => setTimeout(r, delay)); return window.__lic; }
      if (cmd === 'license_status') { if (window.__status === 'throw') throw 'Keychain unavailable'; return window.__lic === 'active' ? window.__status : null; }
      if (cmd === 'license_activate') {
        await new Promise(r => setTimeout(r, 150));
        if (window.__act) throw window.__act;
        window.__lic = 'active';
        return { ...window.__status };
      }
      if (cmd === 'license_deactivate') { if (window.__deact) throw window.__deact; window.__lic = 'locked'; return null; }
      if (cmd === 'license_check_now') { if (window.__check && window.__check.error) throw window.__check.error; if (window.__check) window.__lic = window.__check.state; return window.__lic; }
      if (cmd === 'open_checkout_page' && window.__buyFail) throw 'no browser';
      if (exempt.has(cmd)) return null;
      if (window.__lic !== 'active') throw 'license_required';
      return null;
    };
    window.__TAURI__ = { core: { invoke }, event: { listen: async (n, fn) => { window.__listeners[n] = fn; return () => {}; }, emit: async () => {} } };
  }, [lic, delay, status]);
  await serveCatalogue(page);
  if (release) await release(page);
  return openApp(page);
}
const calls = (page, cmd) => page.evaluate(c => window.__calls.filter(x => x[0] === c).map(x => x[1]), cmd);
const notice = page => page.locator('#notice');
const getKey = page => page.locator('#getkey');
const details = async page => (await licenceRow(page)).locator('[data-act="licence"]').click();
const toTools = page => page.locator('.tbar [data-nav="tools"]').click();
const sheet = page => page.locator('#sheet.on');
async function activatePage(page) {
  await page.locator('#v-start .deal [data-act="activate"]').click();
  await expect(page.locator('#v-activate h1')).toHaveText('Activate OfficeKit');
}
async function fill(page, email = 'buyer@example.com', key = KEY) {
  await page.locator('#a-email').fill(email);
  await page.locator('#a-key').fill(key);
  await page.locator('#a-go').click();
}

test('activation sends the email and key to license_activate, clears both and shows the slots the service reported', async ({ page }) => {
  const problems = await shell(page, 'locked');
  await activatePage(page);
  await expect(page.locator('#v-activate')).not.toContainText('Prototype');
  expect(await buttonCount(page)).toBeLessThanOrEqual(3);
  await fill(page);
  await expect(page.locator('#a-go')).toBeDisabled();
  await expect(page.locator('#v-activate h1')).toHaveText('OfficeKit is activated on this Mac');
  await expect(page.locator('#v-activate .ahead p')).toHaveText('2 of 3 Macs on your license. Your signed license works offline.');
  expect(await calls(page, 'license_activate')).toEqual([{ email: 'buyer@example.com', licenseKey: KEY }]);
  await expect(notice(page)).toBeHidden();
  await expect(page.locator('#a-key')).toHaveCount(0);
  expect(await buttonCount(page)).toBeLessThanOrEqual(3);
  await expect(await licenceRow(page)).toContainText('2 of 3 Macs on your license');
  expect(problems.filter(p => p.includes(KEY) || p.includes('buyer@example.com'))).toEqual([]);
  expect(problems).toEqual([]);
});

for (const [name, error] of [
  ['a bad key', 'The email or license key is not valid. Check both and try again.'],
  ['a network error', 'The licensing service is unavailable. Try again when you are online.'],
  ['too many Macs', 'All device slots for this license are in use. Deactivate another device or contact support.'],
]) {
  test(`activation with ${name} shows the shell's words and stays locked`, async ({ page }) => {
    await shell(page, 'locked');
    await page.evaluate(e => { window.__act = e; }, error);
    await activatePage(page);
    await fill(page);
    await expect(page.locator('#amsg')).toHaveText(error);
    await expect(page.locator('#amsg')).toHaveClass(/err/);
    await expect(page.locator('#a-go')).toBeEnabled();
    await expect(page.locator('#a-go')).toHaveText('Activate license');
    await expect(await licenceRow(page)).toContainText('Not activated');
  });
}

test('opening Activate puts the cursor in the email field, but never takes it out of the key field', async ({ page }) => {
  await shell(page, 'locked');
  await activatePage(page);
  await expect(page.locator('#a-email')).toBeFocused();
  await toTools(page);
  await getKey(page).evaluate(b => { b.click(); document.querySelector('#a-key').focus(); });
  await page.waitForTimeout(150);
  await expect(page.locator('#a-key')).toBeFocused();
});

test('activation checks the email and key before asking the shell, and leaving the page drops what was typed', async ({ page }) => {
  await shell(page, 'locked');
  await activatePage(page);
  await fill(page, 'not-an-email', KEY);
  await expect(page.locator('#amsg')).toHaveText('Enter the email you purchased with to continue.');
  await expect(page.locator('#a-email')).toHaveAttribute('aria-invalid', 'true');
  await fill(page, 'buyer@example.com', '   ');
  await expect(page.locator('#amsg')).toHaveText('Enter your license key to continue.');
  expect(await calls(page, 'license_activate')).toEqual([]);
  await page.locator('#a-key').fill(KEY);
  await toTools(page);
  expect(await page.locator('#a-key').inputValue()).toBe('');
});

test('checking at launch, then active: an action asked for meanwhile goes ahead without Activate', async ({ page }) => {
  await shell(page, 'active', { delay: 1200 });
  await page.locator('#tray [data-act="choose"]').click();
  await expect.poll(() => calls(page, 'file_selection_open').then(c => c.length), { timeout: 4000 }).toBe(1);
  await expect(page.locator('#v-activate')).toBeHidden();
});

test('License details show the counts and record, never sample Mac names, and copy the full activation id', async ({ page, context }) => {
  await context.grantPermissions(['clipboard-read', 'clipboard-write']).catch(() => {});
  await shell(page, 'active');
  await details(page);
  await expect(sheet(page).locator('h2')).toHaveText('OfficeKit is activated');
  const dl = sheet(page).locator('dl');
  await expect(dl).toContainText('2 of 3 in use');
  await expect(dl).toContainText('dGWuTk…9fJA');
  await expect(dl).not.toContainText('Works offline');
  await expect(sheet(page)).not.toContainText('MacBook Pro');
  await expect(sheet(page)).not.toContainText('Mac mini');
  await expect(sheet(page)).toContainText('1 of 3 free');
  expect(await buttonCount(page)).toBeLessThanOrEqual(3);
  await sheet(page).locator('[data-act="copydetails"]').click();
  await expect(page.locator('#ok-ldmsg')).toHaveText(/License details copied\.|Could not copy the license details\./);
});

test('License details that cannot be read say so, with dashes', async ({ page }) => {
  await shell(page, 'active');
  await page.evaluate(() => { window.__status = 'throw'; });
  await details(page);
  await expect(sheet(page).locator('#ok-ldmsg')).toHaveText('License details are unavailable right now.');
  await expect(sheet(page).locator('dl')).toContainText('—');
  await expect(sheet(page).locator('[data-act="copydetails"]')).toHaveCount(0);
});

test('removing this Mac asks the shell with the typed email and key, then locks; offline changes nothing', async ({ page }) => {
  await shell(page, 'active');
  await details(page);
  await sheet(page).locator('[data-act="deactivate"]').click();
  await expect(sheet(page)).not.toContainText('Prototype');
  await page.evaluate(() => { window.__deact = 'The licensing service is unavailable. Try again when you are online.'; });
  await page.locator('#d-email').fill('buyer@example.com');
  await page.locator('#d-key').fill(KEY);
  await page.locator('#d-go').click();
  await expect(page.locator('#dmsg')).toHaveText('Could not reach the licensing service. Nothing was changed and this Mac is still activated. Try again when you are online.');
  await expect(page.locator('#d-go')).toHaveText('Try again');
  await expect(sheet(page)).toHaveCount(1);
  await page.evaluate(() => { window.__deact = 'The email or license key is not valid. Check both and try again.'; });
  await page.locator('#d-go').click();
  await expect(page.locator('#dmsg')).toHaveText('The email or license key is not valid. Check both and try again.');
  await expect(page.locator('#d-go')).toHaveText('Deactivate');
  await page.evaluate(() => { window.__deact = null; });
  await page.locator('#d-go').click();
  await expect(sheet(page)).toHaveCount(0);
  await expect(page.locator('#toast')).toContainText('This Mac was deactivated.');
  await toTools(page);
  await expect(getKey(page)).toHaveText('Get a key');
  expect(await calls(page, 'license_deactivate')).toEqual([{ email: 'buyer@example.com', licenseKey: KEY }, { email: 'buyer@example.com', licenseKey: KEY }, { email: 'buyer@example.com', licenseKey: KEY }]);
  expect(await page.locator('#d-key').inputValue().catch(() => '')).toBe('');
});

test('revoked while open: the details and the notice turn to the new state', async ({ page }) => {
  await shell(page, 'active');
  await details(page);
  await expect(sheet(page).locator('h2')).toHaveText('OfficeKit is activated');
  await page.evaluate(() => { window.__lic = 'revoked'; window.__listeners['license-state-changed']({ payload: 'revoked' }); });
  await expect(sheet(page).locator('.sub')).toHaveText('This license is no longer active.');
  await expect(notice(page)).toContainText('This license is no longer active.');
  await expect(page.locator('#pg-pill[data-act="activate"]')).toBeVisible();
});

test('in its last week an active licence shows the amber strip with the record\'s dates, and the offline row', async ({ page }) => {
  const now = Math.floor(Date.now() / 1000);
  await shell(page, 'active', { status: { ...STATUS, check_overdue: true, offline_until_epoch: now + 5 * 86400, last_checked_epoch: now - 55 * 86400 } });
  await expect(notice(page)).toContainText('Connect to the internet within 7 days.');
  await expect(notice(page)).toContainText('Pro tools pause on');
  await expect(notice(page)).toHaveClass(/warn/);
  await details(page);
  await expect(sheet(page).locator('dl')).toContainText('Works offline');
});

test('Check now runs one licence check; a failure says why and changes nothing', async ({ page }) => {
  await shell(page, 'expired');
  await expect(page.locator('#pg-pill[data-act="checknow"]')).toHaveText('Check now');
  await page.evaluate(() => { window.__check = { error: "OfficeKit couldn't check your license because this Mac's date and time look wrong. Check them in System Settings, then try again." }; });
  await page.locator('#pg-pill[data-act="checknow"]').click();
  await expect(page.locator('#toast')).toContainText('date and time look wrong');
  await expect(page.locator('#pg-pill[data-act="checknow"]')).toHaveText('Check now');
  await page.evaluate(() => { window.__check = { state: 'active' }; });
  await page.locator('#pg-pill[data-act="checknow"]').click();
  await expect(getKey(page)).toBeHidden();
  await expect(notice(page)).toBeHidden();
  expect((await calls(page, 'license_check_now')).length).toBe(2);
});

test('Buy opens the checkout page through the shell', async ({ page }) => {
  await shell(page, 'locked');
  await page.locator('#v-start [data-act="buy"]').click();
  await expect.poll(() => calls(page, 'open_checkout_page').then(c => c.length)).toBe(1);
});

// 1.0.190 started the licence lock only after /api/release answered, and never in a private beta
// (legacy/index.html: `if (!officekitIsPrivateBeta()) officekitInitLicenseLock()`).
const release = profile => page => page.route('**/api/release', route => profile === 'down'
  ? route.fulfill({ status: 503, json: { detail: 'off' } })
  : route.fulfill({ json: { profile, tool_ids: profile === 'private-beta' ? ['loan_emi'] : [], version: '1.0.190', edition: null } }));

test('a private beta never runs the licence lock: no licence read, no notice, no Get a key', async ({ page }) => {
  const problems = await shell(page, 'locked', { release: release('private-beta') });
  await page.waitForTimeout(600);
  expect(await calls(page, 'license_state')).toEqual([]);
  await expect(notice(page)).toBeHidden();
  await expect(getKey(page)).toBeHidden();
  await page.evaluate(() => window.__listeners['license-state-changed'] && window.__listeners['license-state-changed']({ payload: 'locked' }));
  await page.waitForTimeout(100);
  await expect(getKey(page)).toBeHidden();
  await expect(notice(page)).toBeHidden();
  expect(problems).toEqual([]);
});

test('the development profile runs the licence lock once /api/release answers; until then the state is checking', async ({ page }) => {
  let answer;
  await shell(page, 'locked', { release: page => page.route('**/api/release', route => { answer = () => route.fulfill({ json: { profile: 'development', tool_ids: [], version: '1.0.190', edition: null } }); }) });
  await expect(page.locator('#v-start .deal')).toHaveCount(0);
  await toTools(page);
  await expect(getKey(page)).toBeHidden();
  expect(await calls(page, 'license_state')).toEqual([]);
  await expect.poll(() => typeof answer).toBe('function');
  await answer();
  await toTools(page);
  await expect(getKey(page)).toHaveText('Get a key');
});

test('an unreadable release profile still follows the licence (the sidecar and shell enforce it anyway)', async ({ page }) => {
  await shell(page, 'locked', { release: release('down') });
  await toTools(page);
  await expect(getKey(page)).toHaveText('Get a key');
});

test('Buy that cannot open the browser says where to go, with Report bug (1.0.190 error toast)', async ({ page }) => {
  await shell(page, 'locked');
  await page.evaluate(() => { window.__buyFail = true; });
  await page.locator('#v-start [data-act="buy"]').click();
  await expect(page.locator('#toast')).toContainText('Couldn’t open your browser. Go to officekit.app/buy.');
  await expect(page.locator('#toast [data-ok-bug]')).toHaveText('Report bug');
});
