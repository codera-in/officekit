import { expect, test } from '@playwright/test';
import { openApp, serveCatalogue } from './catalogue-real.mjs';

// The first-open intro (plan 2026-12-20-redesign-phase-j-intro-ship, J3): the approved mock in its own page in the
// window's #intro frame. The shell is stubbed (no Keychain, no licence server); every invoke is logged in __calls.
// Under automation the intro plays only with ?intro=auto (setup's ?setup=auto rule).
async function shell(page, { lic = 'locked', path = '/?intro=auto', crash = null, activate = 'ok', profile = 'development' } = {}) {
  await page.addInitScript(([lic, crash, activate]) => {
    Object.assign(window, { __lic: lic, __calls: [], __saved: { setupDone: false, setupVersion: 1 } });
    const answers = {
      crash_notice_pending: () => crash,
      license_state: () => window.__lic,
      license_status: () => null,
      license_activate: () => {
        if (activate !== 'ok') throw activate;
        window.__lic = 'active'; return { device_slots_used: 2, device_slots_allowed: 3 };
      },
      app_settings_status: () => window.__saved,
      app_settings_save: a => { window.__saved = { ...window.__saved, ...a.update, setupVersion: 1 }; return window.__saved; },
      global_desktop_status: () => ({ settings: { enabled: false, windowsEnabled: false, openAtLogin: false, shortcuts: {} } }),
      dictation_hotkey_status: () => ({ state: 'disabled', key: 'right_option' }),
      dictation_model_status: () => ({ model_id: 'parakeet_v3', state: 'missing', message: '', progress: null }),
    };
    const free = new Set(['license_state', 'license_status', 'license_activate', 'crash_notice_pending', 'support_ticket_updates', 'update_install_outcome', 'app_version', 'open_checkout_page']);
    const invoke = async (cmd, args) => {
      window.__calls.push([cmd, args === undefined ? null : JSON.parse(JSON.stringify(args))]);
      if (!free.has(cmd) && window.__lic !== 'active') throw 'license_required';
      return answers[cmd] ? answers[cmd](args) : null;
    };
    window.__TAURI__ = { core: { invoke }, event: { listen: async () => () => {}, emit: async () => {} } };
  }, [lic, crash, activate]);
  await serveCatalogue(page);
  await page.route('**/api/release', route => route.fulfill({ json: { profile, tool_ids: profile === 'private-beta' ? ['loan_emi'] : [], version: '1.0.190', edition: null } }));
  return openApp(page, path);
}
const calls = (page, cmd) => page.evaluate(c => window.__calls.filter(x => x[0] === c).map(x => x[1]), cmd);
const intro = page => page.frameLocator('#intro');
const step = (page, n) => intro(page).locator(`.step.on[data-s="${n}"]`);
// Buttons on show in the intro, counted as AGENTS.md counts them (toggles excluded).
const introButtons = page => page.frame({ url: /officekit-intro\.html/ }).evaluate(() => [...document.querySelectorAll('button')]
  .filter(b => !b.hasAttribute('aria-pressed') && b.getClientRects().length && getComputedStyle(b).visibility !== 'hidden' && !b.closest('[style*="display: none"]')).length);
async function toSteps(page) {
  await expect(intro(page).locator('#lbar')).toBeVisible();
  await intro(page).locator('#skipi').click();
  await expect(step(page, 2)).toBeVisible();
}

test('the first open plays the opening, keeps the picks, lets a locked Mac go on free and lands on Home for a new user', async ({ page }) => {
  const problems = await shell(page, { activate: 'That email and license key don’t match. Check both and try again.' });
  await expect(page.locator('#intro')).toBeVisible();
  expect(await page.evaluate(() => localStorage.getItem('officekit.intro.seen_v1'))).toBe('true');
  // The opening types the first request into the launcher bar.
  await expect(intro(page).locator('#sline')).toHaveText('Type what you need');
  await expect(intro(page).locator('#qres .row').first()).toContainText('Bank Statement Extractor', { timeout: 5000 });
  await toSteps(page);
  expect(await introButtons(page)).toBeLessThanOrEqual(3);

  await intro(page).locator('.pick[data-g="files"]').click();
  await intro(page).locator('.pick[data-g="privacy"]').click();
  await expect(intro(page).locator('.pick[data-g="files"]')).toHaveAttribute('aria-pressed', 'true');
  await intro(page).locator('#next').click();
  await expect(step(page, 3)).toBeVisible();
  await expect(intro(page).locator('#buy')).toBeVisible();
  expect(await introButtons(page)).toBeLessThanOrEqual(3);

  // The mock's checks first; then the licence's own answer, word for word.
  await intro(page).locator('#next').click();
  await expect(intro(page).locator('#amsg')).toHaveText('Enter the email you bought OfficeKit with.');
  await intro(page).locator('#em').fill('me@example.com');
  await intro(page).locator('#lk').fill('OK1-WRONG-KEY');
  await intro(page).locator('#next').click();
  await expect(intro(page).locator('#amsg')).toHaveText('That email and license key don’t match. Check both and try again.');
  expect(await calls(page, 'license_activate')).toEqual([{ email: 'me@example.com', licenseKey: 'OK1-WRONG-KEY' }]);
  await expect(intro(page).locator('#nextlbl')).toHaveText('Try again');

  await intro(page).locator('#buy').click();
  await expect.poll(() => calls(page, 'open_checkout_page')).toHaveLength(1);

  await intro(page).locator('#skip').click(); // "Use the free tools for now"
  await expect(step(page, 4)).toBeVisible();
  expect(await introButtons(page)).toBeLessThanOrEqual(3);
  await intro(page).locator('#next').click(); // Open OfficeKit
  await expect(page.locator('#intro')).toBeHidden();
  await expect(page.locator('#intro')).not.toHaveAttribute('src', /.+/);
  await expect(page.locator('#crumbs')).toHaveText('Home');
  await expect(page.locator('#v-start h1')).toHaveText('Welcome to OfficeKit');
  // "We'll put those tools first": the picked groups lead the sidebar's Tools list, and stay there.
  await expect(page.locator('#nav .ni[data-cat]').nth(0)).toHaveAttribute('data-cat', 'File Utilities');
  // (This catalogue has no Privacy tools, so that pick changes nothing; the rest keep their order.)
  await expect(page.locator('#nav .ni[data-cat]').nth(1)).toHaveAttribute('data-cat', 'Storage & Cleanup');
  await expect(page.locator('#nav .ni[data-cat]').nth(2)).toHaveAttribute('data-cat', 'PDF & Documents');
  expect(await page.evaluate(() => localStorage.getItem('officekit.intro.picks_v1'))).toBe('["files","privacy"]');
  // A locked Mac gets no setup (every step is paid); nothing typed was kept.
  await expect(page.locator('#setup.on')).toHaveCount(0);
  const kept = await page.evaluate(() => JSON.stringify(localStorage) + JSON.stringify(sessionStorage));
  expect(kept).not.toContain('me@example.com');
  expect(kept).not.toContain('OK1-WRONG-KEY');
  expect(problems).toEqual([]);

  // The next launch keeps the order and does not play the intro again (no ?intro=auto: the automation rule).
  await page.goto('/');
  await expect(page.locator('#v-start')).toBeVisible();
  await expect(page.locator('#intro')).toBeHidden();
  await expect(page.locator('#nav .ni[data-cat]').nth(0)).toHaveAttribute('data-cat', 'File Utilities');

  // "You can change this any time": Settings › General › Sidebar, on a Mac that isn't activated too.
  await page.locator('.ni[data-nav="settings"]').click();
  const pick = name => page.locator('#v-settings').getByRole('checkbox', { name, exact: true });
  await expect(pick('Files and folders')).toBeChecked();
  await expect(pick('PDFs')).not.toBeChecked();
  await pick('Files and folders').uncheck();
  await pick('Private information').uncheck();
  await expect(page.locator('#nav .ni[data-cat]').nth(0)).toHaveAttribute('data-cat', 'PDF & Documents');
  await pick('Files and folders').check();
  await expect(page.locator('#nav .ni[data-cat]').nth(0)).toHaveAttribute('data-cat', 'File Utilities');
  await page.goto('/');
  await expect(page.locator('#nav .ni[data-cat]').nth(0)).toHaveAttribute('data-cat', 'File Utilities');
  expect(await page.evaluate(() => localStorage.getItem('officekit.intro.picks_v1'))).toBe('["files"]');
});

test('Unlock activates through the licence, then setup follows the intro', async ({ page }) => {
  await shell(page, { path: '/?intro=auto&setup=auto' });
  await toSteps(page);
  await intro(page).locator('#next').click();
  await intro(page).locator('#em').fill('buyer@example.com');
  await intro(page).locator('#lk').fill('OK1-GOOD-KEY');
  await intro(page).locator('#lk').press('Enter');
  await expect(intro(page).locator('#amsg')).toHaveText('Unlocked. This Mac is 2 of 3 on your license.');
  expect(await calls(page, 'license_activate')).toEqual([{ email: 'buyer@example.com', licenseKey: 'OK1-GOOD-KEY' }]);
  await expect(intro(page).locator('#em')).toHaveValue('');
  await expect(intro(page).locator('#lk')).toHaveValue('');
  await expect(page.locator('#pg-pill')).toBeHidden();
  // The licence is active now, but setup waits for the intro to hand over.
  await page.waitForTimeout(600);
  await expect(page.locator('#setup.on')).toHaveCount(0);
  await intro(page).locator('#next').click();
  await expect(step(page, 4)).toBeVisible();
  await intro(page).locator('#next').click();
  await expect(page.locator('#intro')).toBeHidden();
  await expect(page.locator('#setup.on #pg-st')).toHaveText('What OfficeKit needs, and why');
});

test('a Mac that is already activated skips Unlock; a private beta never asks', async ({ page }) => {
  await shell(page, { lic: 'active' });
  await toSteps(page);
  await intro(page).locator('#next').click();
  await expect(step(page, 4)).toBeVisible();
  expect(await calls(page, 'license_activate')).toEqual([]);

  const beta = await page.context().newPage();
  await shell(beta, { profile: 'private-beta' });
  await toSteps(beta);
  await intro(beta).locator('#next').click();
  await expect(step(beta, 4)).toBeVisible();
});

test('a pending crash notice waits for the intro, and that launch skips setup', async ({ page }) => {
  await shell(page, { lic: 'active', path: '/?intro=auto&setup=auto', crash: { version: '1.0.190', macos: '26.2', restartEnabled: true } });
  await toSteps(page);
  await expect(page.locator('#sheet.on')).toHaveCount(0);
  await intro(page).locator('#skip').click(); // Skip on the first step ends the intro
  await expect(page.locator('#intro')).toBeHidden();
  await expect(page.locator('#sheet.on h2')).toHaveText('OfficeKit closed unexpectedly');
  await page.waitForTimeout(500);
  await expect(page.locator('#setup.on')).toHaveCount(0);
});

test('with Reduce motion nothing moves: only fades, in the intro and at the handover', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.addInitScript(() => {
    const seen = new Set(); window.__moved = () => [...seen];
    const watch = () => { for (const a of document.getAnimations()) {
      const frames = a.effect && a.effect.getKeyframes ? a.effect.getKeyframes() : [];
      const t = a.effect && a.effect.target;
      if (frames.some(k => (k.transform && k.transform !== 'none') || (k.filter && !/blur\(0/.test(k.filter)) || k.height)) seen.add(t && (t.id || String(t.className) || t.tagName));
    } requestAnimationFrame(watch); };
    requestAnimationFrame(watch);
  });
  await shell(page, { lic: 'active' });
  await toSteps(page);
  await intro(page).locator('.pick[data-g="pdf"]').click();
  await intro(page).locator('#next').click();
  await expect(step(page, 4)).toBeVisible();
  // The init script runs in the intro's frame too: each page keeps its own record.
  expect(await page.frame({ url: /officekit-intro\.html/ }).evaluate(() => window.__moved())).toEqual([]);
  await intro(page).locator('#next').click();
  await expect(page.locator('#intro')).toBeHidden();
  expect(await page.evaluate(() => window.__moved())).toEqual([]);
});

test('under automation, without ?intro=auto, the intro never plays', async ({ page }) => {
  await shell(page, { path: '/' });
  await expect(page.locator('#intro')).toBeHidden();
  expect(await page.evaluate(() => localStorage.getItem('officekit.intro.seen_v1'))).toBeNull();
});
