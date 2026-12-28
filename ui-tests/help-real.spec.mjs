import { expect, test } from '@playwright/test';
import { buttonCount, openApp, serveCatalogue } from './catalogue-real.mjs';

// The ? menu, updates, Help & feedback, the crash notice and the communications notice (plan
// 2026-12-20-redesign-phase-g-setup-licence-help, G2–G5), on a stubbed shell and local API. Nothing reaches a real
// licence, update or support server.
const FEED = JSON.stringify({ schema: 1, versions: [
  { version: '9.9.9', date: '2026-12-19', new: ['Copy text in screenshots'], improved: [], fixed: ['PDF previews open faster'] },
  { version: '9.9.8', date: '2026-12-10', new: ['Two calculators'], improved: [], fixed: [] },
  { version: '1.0.100', date: '2026-01-01', new: ['Old news'], improved: [], fixed: [] },
] });
const UPDATE = { status: 'update_available', current_version: '1.0.190', latest_version: '9.9.9', update_available: true, release_notes: '## New\n- Manifest note', download_url: 'https://officekit.app/d.dmg', download_sha256: 'a'.repeat(64), download_size: 212_400_000 };
const CURRENT = { status: 'up_to_date', current_version: '1.0.190', latest_version: '1.0.190', update_available: false, release_notes: '' };

async function start(page, { lic = 'active', profile = 'development', update = UPDATE, banner = { active: false, banner_type: 'info', message: '' }, native = {}, feed = FEED } = {}) {
  await page.addInitScript(([lic, native, feed]) => {
    Object.assign(window, { __lic: lic, __calls: [], __listeners: {}, __n: native, __feed: feed, __dl: [] });
    const exempt = new Set(['license_state', 'license_status', 'support_ticket_submit', 'support_ticket_updates', 'support_ticket_list', 'crash_notice_pending', 'crash_notice_dismiss', 'update_install_outcome', 'app_version', 'open_checkout_page']);
    const invoke = async (cmd, args) => {
      window.__calls.push([cmd, args === undefined ? null : JSON.parse(JSON.stringify(args))]);
      if (cmd === 'license_state') return window.__lic;
      if (cmd === 'license_status') return { device_slots_used: 1, device_slots_allowed: 3 };
      if (!exempt.has(cmd) && window.__lic !== 'active') throw 'license_required';
      const v = window.__n[cmd];
      if (cmd === 'release_feed_fetch') return window.__feed;
      if (cmd === 'update_download_status') return window.__dl.length > 1 ? window.__dl.shift() : (window.__dl[0] || { state: 'idle' });
      if (typeof v === 'string' && v.startsWith('throw:')) throw v.slice(6);
      if (typeof v === 'string' && v.startsWith('fn:')) return (0, eval)(v.slice(3))(args, window);
      return v === undefined ? null : JSON.parse(JSON.stringify(v));
    };
    window.__TAURI__ = { core: { invoke }, event: { listen: async (n, fn) => { window.__listeners[n] = fn; return () => {}; }, emit: async () => {} } };
  }, [lic, native, feed]);
  await serveCatalogue(page);
  const api = [];
  await page.route('**/api/release', route => { api.push('release'); return route.fulfill({ json: { profile, tool_ids: profile === 'private-beta' ? ['loan_emi'] : [], version: '1.0.190', edition: null } }); });
  await page.route('**/api/system/check-update', route => { api.push('check-update'); return update === 'down' ? route.fulfill({ status: 503, json: {} }) : route.fulfill({ json: update }); });
  await page.route('**/api/communications/banner', route => route.fulfill({ json: banner }));
  const problems = await openApp(page);
  return { api, problems };
}
const calls = (page, cmd) => page.evaluate(c => window.__calls.filter(x => x[0] === c).map(x => x[1]), cmd);
const sheet = page => page.locator('#sheet.on');
const notice = page => page.locator('#notice');
const menu = async page => { await page.locator('#helpbtn').click(); await expect(page.locator('#helpmenu')).toHaveClass(/on/); return page.locator('#helpmenu'); };
const setDl = (page, list) => page.evaluate(l => { window.__dl = l; }, list);

test('an update found at launch lights the ? dot and the notice; Update… downloads, verifies and installs it', async ({ page }) => {
  const { api, problems } = await start(page);
  await expect(notice(page)).toContainText('OfficeKit 9.9.9 is available. You have 1.0.190.');
  await expect(page.locator('#helpbtn .ok-hdot')).toBeVisible();
  const m = await menu(page);
  await expect(m.locator('[data-act="update"]')).toHaveText('Update to 9.9.9');
  await page.keyboard.press('Escape');
  await notice(page).locator('[data-act="updatedlg"]').click();
  await expect(sheet(page).locator('h2')).toHaveText('OfficeKit 9.9.9 is available');
  await expect(sheet(page).locator('.sub')).toHaveText('You have 1.0.190. Download size: 212 MB.');
  await expect(sheet(page)).toContainText('What’s new since 1.0.190 · 2 releases');
  await expect(sheet(page)).toContainText('Copy text in screenshots');
  await expect(sheet(page)).not.toContainText('Old news');
  await expect(sheet(page)).not.toContainText('Prototype');
  expect(await buttonCount(page)).toBeLessThanOrEqual(3);
  await setDl(page, [{ state: 'downloading', version: '9.9.9', received: 106_200_000, total: 212_400_000 }, { state: 'ready', version: '9.9.9' }]);
  await sheet(page).locator('[data-ok-upd="dl"]').click();
  expect(await calls(page, 'update_download_start')).toEqual([{ version: '9.9.9', url: UPDATE.download_url, sha256: UPDATE.download_sha256, size: UPDATE.download_size }]);
  await expect(sheet(page).locator('h2')).toHaveText('OfficeKit 9.9.9 is ready to install');
  await setDl(page, [{ state: 'installing', version: '9.9.9', step: 'copying', copied: 5, total: 10 }]);
  await sheet(page).locator('[data-ok-upd="install"]').click();
  await expect(sheet(page).locator('h2')).toHaveText('Installing OfficeKit 9.9.9');
  await expect(sheet(page).locator('.ok-steps li')).toHaveCount(4);
  await expect(sheet(page).locator('[role="progressbar"]')).toHaveAttribute('aria-valuenow', '50');
  // The copy line sits under the bar in the text column, not in the 18px icon column (it wrapped one word per line).
  const bar = await sheet(page).locator('[role="progressbar"]').boundingBox();
  const copyLine = await sheet(page).locator('.ok-steps li p').boundingBox();
  expect(Math.abs(copyLine.x - bar.x)).toBeLessThan(1);
  expect(copyLine.width).toBeGreaterThan(100);
  expect(await calls(page, 'update_install_and_restart')).toEqual([{ fallback: false }]);
  expect(api.filter(x => x === 'check-update').length).toBe(1);
  expect(problems).toEqual([]);
});

test('install waits while dictation records, and offers the installer when OfficeKit cannot replace itself', async ({ page }) => {
  await start(page, { native: { dictation_hotkey_status: { state: 'recording' }, update_install_and_restart: 'throw:OfficeKit cannot replace itself here. Open the installer and drag OfficeKit to Applications.' } });
  await setDl(page, [{ state: 'ready', version: '9.9.9' }]);
  await notice(page).locator('[data-act="updatedlg"]').click();
  await sheet(page).locator('[data-ok-upd="install"]').click();
  await expect(sheet(page).locator('h2')).toHaveText('Finish what is running first');
  expect(await calls(page, 'update_install_and_restart')).toEqual([]);
  await page.evaluate(() => { window.__n.dictation_hotkey_status = { state: 'idle' }; });
  await sheet(page).locator('[data-act="close"]').click();
  await expect(sheet(page)).toHaveCount(0);
  await notice(page).locator('[data-act="updatedlg"]').click();
  await sheet(page).locator('[data-ok-upd="install"]').click();
  await expect(sheet(page).locator('h2')).toHaveText('OfficeKit can’t replace itself here');
  await sheet(page).locator('[data-ok-upd="openinst"]').click();
  await expect.poll(() => calls(page, 'update_install_and_restart')).toEqual([{ fallback: false }, { fallback: true }]);
});

test('× hides the update notice for that version only', async ({ page }) => {
  await start(page);
  await notice(page).locator('[data-act="closenotice"]').click();
  await expect(notice(page)).toBeHidden();
  expect(await page.evaluate(() => localStorage.getItem('officekit.update-banner-dismissed'))).toBe('9.9.9');
  // The ? menu still offers the update.
  await expect((await menu(page)).locator('[data-act="update"]')).toHaveText('Update to 9.9.9');
  await page.keyboard.press('Escape');
});

test('Check for updates… says up to date, or that the server could not be reached', async ({ page }) => {
  await start(page, { update: CURRENT });
  await expect((await menu(page)).locator('[data-act="update"]')).toHaveText('Check for updates…');
  await page.locator('#helpmenu [data-act="update"]').click();
  await expect(sheet(page).locator('h2')).toHaveText('You’re up to date');
  await expect(sheet(page).locator('.sub')).toHaveText('OfficeKit 1.0.190 is the latest release.');
  await page.unroute('**/api/system/check-update');
  await page.route('**/api/system/check-update', route => route.fulfill({ status: 503, json: {} }));
  await sheet(page).locator('[data-act="close"]').click();
  await expect(sheet(page)).toHaveCount(0);
  await (await menu(page)).locator('[data-act="update"]').click();
  await expect(sheet(page).locator('h2')).toHaveText('Couldn’t check for updates');
});

test('a locked Mac checks for no updates and the ? menu offers none', async ({ page }) => {
  const { api } = await start(page, { lic: 'locked' });
  await page.waitForTimeout(300);
  expect(api).not.toContain('check-update');
  await expect((await menu(page)).locator('[data-act="update"]')).toHaveCount(0);
});

test('a private beta checks for no updates, runs no licence lock and sells nothing', async ({ page }) => {
  const { api } = await start(page, { lic: 'locked', profile: 'private-beta' });
  await page.waitForTimeout(500);
  // 1.0.190 never started the licence lock in a private beta, and hid its licence badge.
  await expect(notice(page)).toBeHidden();
  await expect(page.locator('#getkey')).toBeHidden();
  expect(await calls(page, 'license_state')).toEqual([]);
  const m = await menu(page);
  await expect(m.locator('[data-act="update"]')).toHaveCount(0);
  await expect(m.locator('.ok-ver')).toHaveText(/· Private beta$/);
  await expect(m.locator('.ok-ver')).toBeDisabled();
  expect(api).not.toContain('check-update');
});

test('after an install the reopened window says how it went, once', async ({ page }) => {
  await start(page, { update: CURRENT, native: { update_install_outcome: { from: '1.0.189', to: '1.0.190', installed: true } } });
  await expect(notice(page)).toContainText('Updated to OfficeKit 1.0.190.');
  await notice(page).locator('[data-act="closenotice"]').click();
  await expect(notice(page)).toBeHidden();
});

test('Help & feedback lists this Mac\'s reports and sends a new one through the shell', async ({ page }) => {
  const list = [{ ticketId: 'OK-4F7M2', title: 'Compress stalls', kind: 'bug', status: 'fixed', fixedIn: '1.0.189', sentAt: 1765000000, removeAfter: 1767000000 }];
  await start(page, { native: { support_ticket_list: list, support_ticket_submit: 'fn:(a,w)=>{ if(w.__sendFail) throw w.__sendFail; return "OK-ABC12"; }' } });
  await (await menu(page)).locator('[data-act="report"]').click();
  await expect(sheet(page).locator('h2')).toHaveText('Help & feedback');
  await expect(sheet(page).locator('.ok-fbn')).toHaveText('1');
  expect(await buttonCount(page)).toBeLessThanOrEqual(3);
  await sheet(page).locator('[data-ok-fbtab="mine"]').click();
  await expect(sheet(page).locator('[data-ok-fbmine] .li')).toHaveCount(1);
  await expect(sheet(page).locator('[data-ok-fbmine]')).toContainText('Compress stalls');
  await expect(sheet(page).locator('[data-ok-fbmine]')).toContainText('Fixed in 1.0.189');
  await expect(sheet(page).locator('[data-ok-fbmine]')).toContainText('OK-4F7M2');
  await expect(sheet(page)).not.toContainText('Add a CAGR calculator');
  await sheet(page).locator('[data-ok-fbtab="new"]').click();
  await sheet(page).locator('#fb-send').click();
  await expect(page.locator('#fb-msg')).toHaveText('Add a short title and describe your feedback before sending.');
  await page.locator('#fb-title').fill('Export fails');
  await page.locator('#fb-desc').fill('It stops at 90%.');
  await page.evaluate(() => { window.__sendFail = 'Could not reach OfficeKit support. Nothing was sent and your text is kept here. Try again when you are online.'; });
  await sheet(page).locator('#fb-send').click();
  await expect(page.locator('#fb-msg')).toHaveText(/^Could not reach OfficeKit support\./);
  await expect(page.locator('#fb-send')).toHaveText('Try again');
  await expect(page.locator('#fb-title')).toHaveValue('Export fails');
  await page.evaluate(() => { window.__sendFail = null; });
  await page.locator('#fb-email').fill('me@example.com');
  await sheet(page).locator('#fb-send').click();
  await expect(page.locator('#fb-msg')).toHaveText('Sent. Your reference is OK-ABC12. We will tell you in the app when a fix ships and email you.');
  await expect(page.locator('#fb-send')).toHaveText('Send report');
  await expect(page.locator('#fb-title')).toHaveValue('');
  const sent = await calls(page, 'support_ticket_submit');
  expect(sent[1]).toEqual({ draft: { kind: 'bug', title: 'Export fails', description: 'It stops at 90%.', email: 'me@example.com', publicationConsent: false } });
});

test('a testimonial needs a display name before publication is allowed', async ({ page }) => {
  await start(page, { native: { support_ticket_submit: 'OK-T1' } });
  await (await menu(page)).locator('[data-act="report"]').click();
  await page.locator('#fb-type').selectOption('Leave a testimonial');
  await page.locator('#fb-title').fill('Love it');
  await page.locator('#fb-desc').fill('Great app');
  await page.locator('#fb-ok').check();
  await sheet(page).locator('#fb-send').click();
  await expect(page.locator('#fb-msg')).toHaveText('Add a display name before allowing publication.');
  await page.locator('#fb-name').fill('Ann');
  await sheet(page).locator('#fb-send').click();
  await expect(page.locator('#fb-msg')).toContainText('OK-T1');
  expect((await calls(page, 'support_ticket_submit'))[0].draft).toEqual({ kind: 'testimonial', title: 'Love it', description: 'Great app', displayName: 'Ann', publicationConsent: true });
});

test('Request this tool now sends the request as a feature report', async ({ page }) => {
  await start(page, { native: { support_ticket_submit: 'OK-REQ1' } });
  await serveCatalogue(page, { search: () => [] });
  await page.keyboard.press('Meta+k');
  await page.locator('#pin').fill('zebra stripes');
  await page.locator('#presults [data-act="psrequest"]').click();
  await expect(page.locator('#fb-title')).toHaveValue('Request tool: zebra stripes');
  await sheet(page).locator('#fb-send').click();
  await expect(page.locator('#fb-msg')).toContainText('OK-REQ1');
  const d = (await calls(page, 'support_ticket_submit'))[0].draft;
  expect(d.kind).toBe('feature');
  expect(d.title).toBe('Request tool: zebra stripes');
});

test('a report fixed since the last launch is announced once', async ({ page }) => {
  await start(page, { native: { support_ticket_updates: [{ ticketId: 'OK-4F7M2', fixedIn: '1.0.190' }] } });
  await expect(page.locator('#toast')).toContainText('Your report OK-4F7M2 is fixed in OfficeKit 1.0.190.');
});

test('the crash notice shows what the shell recorded and sends only that, through Help & feedback', async ({ page }) => {
  await start(page, { update: CURRENT, native: { crash_notice_pending: { version: '1.0.190', macos: '26.2', closedAtMs: Date.UTC(2026, 11, 18, 16, 42), restartEnabled: false }, support_ticket_submit: 'OK-9XQ3T', crash_restart_set: true } });
  await expect(sheet(page).locator('h2')).toHaveText('OfficeKit closed unexpectedly');
  await expect(sheet(page).locator('dl')).toContainText('26.2');
  await expect(sheet(page)).not.toContainText('15.2');
  expect(await buttonCount(page)).toBeLessThanOrEqual(3);
  await page.locator('#ok-crrestart').check();
  await expect.poll(() => calls(page, 'crash_restart_set')).toEqual([{ enabled: true }]);
  await sheet(page).locator('[data-ok-crsend]').click();
  await expect(sheet(page).locator('h2')).toHaveText('Thank you. Report sent');
  await expect(sheet(page).locator('.sub')).toHaveText('Your reference is OK-9XQ3T. We tell you here when a fix ships.');
  const d = (await calls(page, 'support_ticket_submit'))[0].draft;
  expect(d.title).toBe('OfficeKit closed unexpectedly');
  expect(d.description).toMatch(/^OfficeKit 1\.0\.190 closed unexpectedly on .*\nmacOS 26\.2\.\nSent from the closed-unexpectedly notice\.$/);
  expect((await calls(page, 'crash_notice_dismiss')).length).toBe(1);
});

test('Not now dismisses the crash notice; a failed send says so and offers Try again', async ({ page }) => {
  await start(page, { update: CURRENT, native: { crash_notice_pending: { version: '1.0.190', restartEnabled: true }, support_ticket_submit: 'throw:OfficeKit support is temporarily unavailable. Nothing was sent.' } });
  await expect(sheet(page)).toContainText('and reopened by itself');
  await expect(page.locator('#ok-crrestart')).toHaveCount(0);
  await sheet(page).locator('[data-ok-crsend]').click();
  await expect(page.locator('#ok-crmsg')).toHaveText('OfficeKit support is temporarily unavailable. Nothing was sent.');
  await expect(sheet(page).locator('[data-ok-crsend]')).toHaveText('Try again');
  await sheet(page).locator('[data-ok-crlater]').click();
  await expect(sheet(page)).toHaveCount(0);
  expect((await calls(page, 'crash_notice_dismiss')).length).toBe(1);
});

test('the communications notice shows an active message as text, after the licence notice, until ×', async ({ page }) => {
  await start(page, { update: CURRENT, banner: { active: true, banner_type: 'warning', message: 'Support replies take longer this week. <b>x</b>', action_link: '#', action_text: 'More' } });
  await expect(notice(page)).toContainText('Support replies take longer this week. <b>x</b>');
  await expect(notice(page)).toHaveClass(/warn/);
  await expect(notice(page).locator('a')).toHaveCount(0);
  await notice(page).locator('[data-act="closenotice"]').click();
  await expect(notice(page)).toBeHidden();
  await page.reload();
  await expect(page.locator('#v-start')).toBeVisible();
  await page.waitForTimeout(300);
  await expect(notice(page)).toBeHidden();
});

test('an inactive communications message shows nothing; a revoked Mac sees its licence notice first', async ({ page }) => {
  await start(page, { lic: 'revoked', banner: { active: true, banner_type: 'info', message: 'Hello' } });
  await expect(notice(page)).toContainText('This license is no longer active.');
  await expect(notice(page)).not.toContainText('Hello');
});

test('What’s new after an install starts with the installed version; before one it lists only newer ones', async ({ page }) => {
  const own = await (await page.request.get('/')).text().then(t => /name="officekit-version" content="([^"]+)"/.exec(t)[1]);
  const v = (version, line) => ({ version, date: '2026-12-19', new: [line], improved: [], fixed: [] });
  const feed = list => JSON.stringify({ schema: 1, versions: list });
  await start(page, { update: CURRENT, native: { update_install_outcome: { from: '1.0.189', to: own, installed: true } }, feed: feed([v('9.0.1', 'Later work'), v(own, 'What you just got'), v('1.0.1', 'Old news')]) });
  await notice(page).getByText('What’s new').click();
  await expect(sheet(page)).toContainText('What you just got');
  await expect(sheet(page)).not.toContainText('Old news');
  await sheet(page).getByRole('button', { name: 'Close' }).click();
  // The update-available notice and Quick controls open the same list for an update.
  await page.evaluate(() => { const b = Object.assign(document.createElement('button'), { hidden: true }); b.dataset.act = 'whatsnew'; document.querySelector('#win').append(b); b.click(); });
  await expect(sheet(page)).toContainText('Later work');
  await expect(sheet(page)).not.toContainText('What you just got');
});

test('What’s new after an install says when this version has no notes yet', async ({ page }) => {
  await start(page, { update: CURRENT, native: { update_install_outcome: { from: '1.0.189', to: '1.0.190', installed: true } }, feed: JSON.stringify({ schema: 1, versions: [{ version: '1.0.1', date: '2025-01-01', new: ['Old news'], improved: [], fixed: [] }] }) });
  await notice(page).getByText('What’s new').click();
  await expect(sheet(page)).toContainText('Notes for this version aren’t available yet.');
});
