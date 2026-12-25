import { expect, test } from '@playwright/test';
import { buttonCount, openApp, serveCatalogue } from './catalogue-real.mjs';

// What the parked update-banner, support-send-report, crash and tour specs held that no live test did: the update
// notice across versions, a lock and a return to the window; My reports after a send and with nothing sent.
// The rest of those specs is held by ui-tests/help-real.spec.mjs, ui-tests/setup-real.spec.mjs and the Node tests named in
// docs/parity/test-migration/browser-shell-settings-system.md. The shell and the local API are stubbed.
const update = v => ({ status: 'update_available', current_version: '1.0.190', latest_version: v, update_available: true, release_notes: '## New\n- A note', download_url: 'https://officekit.app/d.dmg', download_sha256: 'a'.repeat(64), download_size: 212_400_000 });
const CURRENT = { status: 'up_to_date', current_version: '1.0.190', latest_version: '1.0.190', update_available: false, release_notes: '' };

async function start(page, { lic = 'active', answer = { body: update('9.9.1'), count: 0 }, reports = [] } = {}) {
  await page.addInitScript(([lic, reports]) => {
    // The window's clock can be moved on without touching its timers.
    const real = Date.now; window.__skew = 0; Date.now = () => real() + window.__skew;
    Object.assign(window, { __lic: lic, __calls: [], __listeners: {}, __reports: reports, __sent: 0 });
    const exempt = new Set(['license_state', 'license_status', 'support_ticket_submit', 'support_ticket_updates', 'support_ticket_list', 'crash_notice_pending', 'crash_notice_dismiss', 'update_install_outcome', 'app_version', 'open_checkout_page']);
    const invoke = async (cmd, args) => {
      window.__calls.push([cmd, args === undefined ? null : JSON.parse(JSON.stringify(args))]);
      if (cmd === 'license_state') return window.__lic;
      if (cmd === 'license_status') return { device_slots_used: 1, device_slots_allowed: 3 };
      if (!exempt.has(cmd) && window.__lic !== 'active') throw 'license_required';
      if (cmd === 'update_download_status') return { state: 'idle' };
      if (cmd === 'app_settings_status') return { setupDone: true, setupVersion: 1 };
      if (cmd === 'support_ticket_list') return JSON.parse(JSON.stringify(window.__reports));
      if (cmd === 'support_ticket_submit') {
        window.__sent += 1;
        const ticketId = `OK-E2E${window.__sent}`;
        window.__reports.unshift({ ticketId, title: args.draft.title, kind: args.draft.kind, sentAt: 1_796_000_000, status: 'received', fixedIn: null, removeAfter: null });
        return ticketId;
      }
      return null;
    };
    window.__TAURI__ = { core: { invoke }, event: { listen: async (n, fn) => { window.__listeners[n] = fn; return () => {}; }, emit: async () => {} } };
  }, [lic, reports]);
  await serveCatalogue(page);
  await page.route('**/api/release', route => route.fulfill({ json: { profile: 'development', tool_ids: [], version: '1.0.190', edition: null } }));
  await page.route('**/api/system/check-update', route => { answer.count += 1; return route.fulfill({ json: answer.body }); });
  await page.route('**/api/communications/banner', route => route.fulfill({ json: { active: false, banner_type: 'info', message: '' } }));
  const problems = await openApp(page);
  return { answer, problems };
}
const notice = page => page.locator('#notice');
const sheet = page => page.locator('#sheet.on');
const setLic = (page, lic) => page.evaluate(lic => { window.__lic = lic; window.__listeners['license-state-changed']({ payload: lic }); }, lic);
// Coming back to the window, as macOS reports it.
const comeBack = page => page.evaluate(() => { window.dispatchEvent(new Event('focus')); });
const later = (page, minutes) => page.evaluate(m => { window.__skew += m * 60 * 1000; }, minutes);
const openFeedback = async page => {
  await page.locator('#helpbtn').click();
  await page.locator('#helpmenu [data-act="report"]').click();
  await expect(sheet(page).locator('h2')).toHaveText('Help & feedback');
};

test('the update notice has one way forward, and × hides it for that version only: a newer version brings it back', async ({ page }) => {
  const { answer, problems } = await start(page);
  await expect(notice(page)).toContainText('OfficeKit 9.9.1 is available. You have 1.0.190.');
  await expect(notice(page).locator('.btn')).toHaveCount(0);
  expect(await buttonCount(page)).toBeLessThanOrEqual(3);
  await expect(page.locator('#helpbtn .ok-hdot')).toBeVisible();
  await notice(page).locator('[data-act="closenotice"]').click();
  await expect(notice(page)).toBeHidden();
  // The same version found again stays hidden; the dot stays, because the update is still waiting.
  await later(page, 120);
  const before = answer.count;
  await comeBack(page);
  await expect.poll(() => answer.count).toBe(before + 1);
  await expect(notice(page)).toBeHidden();
  await expect(page.locator('#helpbtn .ok-hdot')).toBeVisible();
  answer.body = update('9.9.2');
  await later(page, 120);
  await comeBack(page);
  await expect(notice(page)).toContainText('OfficeKit 9.9.2 is available.');
  expect(problems).toEqual([]);
});

test('coming back to the window checks for an update only when the last check is over an hour old', async ({ page }) => {
  const { answer } = await start(page, { answer: { body: CURRENT, count: 0 } });
  await expect.poll(() => answer.count).toBe(1);
  await expect(notice(page)).toBeHidden();
  // 59 minutes on: coming back asks nothing. Two more minutes: it asks once. Had the first return asked, the count
  // would be 3 here, so no wait is needed to know it did not.
  await later(page, 59);
  await comeBack(page);
  await later(page, 2);
  await comeBack(page);
  await expect.poll(() => answer.count).toBe(2);
  await comeBack(page);
  await later(page, 61);
  await comeBack(page);
  await expect.poll(() => answer.count).toBe(3);
  await expect(page.locator('#helpbtn .ok-hdot')).toBeHidden();
  expect(answer.count).toBe(3);
});

test('an update notice already showing goes when the Mac locks, and a locked Mac asks for none on return', async ({ page }) => {
  const { answer } = await start(page);
  await expect(notice(page)).toContainText('OfficeKit 9.9.1 is available.');
  await setLic(page, 'locked');
  await expect(notice(page).getByText('is available')).toBeHidden();
  await expect(page.locator('#helpbtn .ok-hdot')).toBeHidden();
  // Two hours on, a locked Mac asks nothing on return; once it is active again the same return asks once.
  const before = answer.count;
  await later(page, 120);
  await comeBack(page);
  await setLic(page, 'active');
  await expect(page.locator('#getkey')).toBeHidden();
  await comeBack(page);
  await expect.poll(() => answer.count).toBeGreaterThan(before);
  await expect(notice(page)).toContainText('OfficeKit 9.9.1 is available.');
  expect(answer.count).toBeLessThanOrEqual(before + 2);
});

test('a report that was just sent is in My reports straight away, with its reference', async ({ page }) => {
  await start(page, { answer: { body: CURRENT, count: 0 } });
  await openFeedback(page);
  await page.locator('#fb-title').fill('Snippets do not expand');
  await page.locator('#fb-desc').fill('I typed the keyword and nothing happened.');
  await page.locator('#fb-send').click();
  await expect(page.locator('#fb-msg')).toContainText('Sent. Your reference is OK-E2E1');
  await expect(sheet(page).locator('.ok-fbn')).toHaveText('1');
  await sheet(page).locator('[data-ok-fbtab="mine"]').click();
  await expect(sheet(page).locator('[data-ok-fbmine] .li')).toHaveCount(1);
  await expect(sheet(page).locator('[data-ok-fbmine]')).toContainText('Snippets do not expand');
  await expect(sheet(page).locator('[data-ok-fbmine]')).toContainText('OK-E2E1');
  expect(await buttonCount(page)).toBeLessThanOrEqual(3);
});

test('My reports with nothing sent says so and leads back to a new report; reports show newest first, a hostile title as text', async ({ page }) => {
  await start(page, { answer: { body: CURRENT, count: 0 } });
  await openFeedback(page);
  await sheet(page).locator('[data-ok-fbtab="mine"]').click();
  await expect(sheet(page)).toContainText('No reports yet');
  await expect(page.locator('#fb-title')).toHaveCount(0);
  await sheet(page).getByText('Write a report').click();
  await expect(page.locator('#fb-title')).toBeVisible();
  await expect(page.locator('#fb-send')).toHaveText('Send report');
  await page.keyboard.press('Escape');
  await page.evaluate(() => { window.__reports = [
    { ticketId: 'OK-7Q4M2XR9DA', title: 'PDF merge stops at the second file', kind: 'bug', sentAt: 1_796_000_000, status: 'received', fixedIn: null, removeAfter: null },
    { ticketId: 'OK-3HD8KPW2NE', title: '<b>Dark</b> reminder window', kind: 'feature', sentAt: 1_795_300_000, status: 'fixed', fixedIn: '1.0.136', removeAfter: 1_797_000_000 },
    { ticketId: 'OK-9XK2TEF6MB', title: '', kind: '', sentAt: null, status: 'received', fixedIn: null, removeAfter: null },
  ]; });
  await openFeedback(page);
  await expect(sheet(page).locator('.ok-fbn')).toHaveText('3');
  await sheet(page).locator('[data-ok-fbtab="mine"]').click();
  const rows = sheet(page).locator('[data-ok-fbmine] .li');
  await expect(rows).toHaveCount(3);
  await expect(rows.nth(0)).toContainText('PDF merge stops at the second file');
  await expect(rows.nth(0)).toContainText('Received');
  await expect(rows.nth(0)).toContainText('OK-7Q4M2XR9DA');
  await expect(rows.nth(1)).toContainText('<b>Dark</b> reminder window');
  await expect(rows.nth(1).locator('b b')).toHaveCount(0);
  await expect(rows.nth(1)).toContainText('Fixed in 1.0.136');
  await expect(rows.nth(2)).toContainText('OK-9XK2TEF6MB');
  await expect(page.locator('#fb-title')).toHaveCount(0);
  await expect(sheet(page).getByRole('button', { name: /refresh/i })).toHaveCount(0);
  expect(await buttonCount(page)).toBeLessThanOrEqual(3);
});
