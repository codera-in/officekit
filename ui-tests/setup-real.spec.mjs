import { goTool } from './go-tool.mjs';
import { expect, test } from '@playwright/test';
import { buttonCount, openApp, serveCatalogue } from './catalogue-real.mjs';

// First-run setup and the tour (plan 2026-12-20-redesign-phase-g-setup-licence-help, G6): 1.0.190's flow in the
// prototype's dialog. The shell is stubbed (no Keychain, no licence server); every invoke is logged in __calls.
// Under automation setup opens only with ?setup=auto and the tour only with ?tour=auto, as in 1.0.190.
const DESK = { enabled: false, windowsEnabled: false, openAtLogin: false, shortcuts: { 'launcher.open': { keyCode: 49, modifierMask: 8 }, 'clipboard.history': { keyCode: 9, modifierMask: 10 }, 'window.left-half': { keyCode: 123, modifierMask: 3 } } };
async function shell(page, { lic = 'active', path = '/?setup=auto', crash = null, saved = { setupDone: false, setupVersion: 1 } } = {}) {
  await page.addInitScript(([lic, crash, saved, desk]) => {
    Object.assign(window, { __lic: lic, __calls: [], __saved: saved, __desk: desk, __clash: null });
    const perm = { dictation_microphone_permission: 'granted', dictation_accessibility_permission: 'undetermined', dictation_screen_recording_permission: 'denied', calendar_permission_status: 'undetermined' };
    const answers = {
      crash_notice_pending: () => crash,
      license_state: () => window.__lic,
      license_status: () => null,
      license_activate: () => { window.__lic = 'active'; return { device_slots_used: 1, device_slots_allowed: 3 }; },
      app_settings_status: () => window.__saved,
      app_settings_save: a => { window.__saved = { ...window.__saved, ...a.update, setupVersion: 1 }; return window.__saved; },
      global_desktop_status: () => ({ settings: window.__desk }),
      global_desktop_configure: a => { if (window.__clash) throw window.__clash; window.__desk = a.settings; return { settings: a.settings }; },
      dictation_hotkey_status: () => ({ state: 'disabled', key: 'right_option' }),
      dictation_hotkey_configure: () => ({ state: 'disabled', key: 'left_control' }),
      // Once the download is asked for, the shell reports it in progress until it ends (never, here).
      dictation_model_status: () => ({ model_id: window.__model || 'parakeet_v3', state: window.__prep ? 'preparing' : 'missing', message: '', progress: window.__prep ? { fraction: 0.25, bytes_downloaded: 37748736, bytes_total: 155189248 } : null }),
      dictation_model_select: a => { window.__model = a.modelId; return { model_id: a.modelId, state: 'missing', message: '' }; },
      dictation_prepare_model: () => { window.__prep = true; return new Promise(() => {}); },
    };
    const free = new Set(['license_state', 'license_status', 'license_activate', 'crash_notice_pending', 'support_ticket_updates', 'update_install_outcome', 'app_version']);
    const invoke = async (cmd, args) => {
      window.__calls.push([cmd, args === undefined ? null : JSON.parse(JSON.stringify(args))]);
      if (!free.has(cmd) && window.__lic !== 'active') throw 'license_required';
      if (Object.hasOwn(perm, cmd)) return { permission: perm[cmd], steps: cmd.includes('accessibility') ? 'In System & App Protection Override, press +, pick OfficeKit.' : undefined };
      return answers[cmd] ? answers[cmd](args) : null;
    };
    window.__TAURI__ = { core: { invoke }, event: { listen: async () => () => {}, emit: async () => {} } };
  }, [lic, crash, saved, DESK]);
  await serveCatalogue(page);
  return openApp(page, path);
}
const calls = (page, cmd) => page.evaluate(c => window.__calls.filter(x => x[0] === c).map(x => x[1]), cmd);
const dialog = page => page.locator('#setup.on');
const store = (page, k) => page.evaluate(k => localStorage.getItem(k), k);

test('setup reads access, starts from what is on, applies the tools on leaving that step, downloads the chosen model and marks itself done', async ({ page }) => {
  const problems = await shell(page);
  await expect(dialog(page).locator('#pg-st')).toHaveText('What OfficeKit needs, and why');
  const row = id => dialog(page).locator(`[data-permission-row="${id}"]`);
  await expect(row('microphone')).toContainText('Allowed');
  await expect(row('accessibility').locator('[data-pgallow]')).toHaveText('Allow');
  // What to press in System Settings, in the words this macOS uses, before the person goes there.
  await expect(row('accessibility')).toContainText('App control');
  await expect(row('accessibility').locator('.pg-how')).toHaveText('In System & App Protection Override, press +, pick OfficeKit.');
  await expect(row('calendar').locator('.pg-how')).toHaveCount(0);
  // Screen Recording explains itself only once it was asked for and is still off.
  await expect(row('screen').locator('.pg-how')).toHaveCount(0);
  await row('screen').locator('[data-pgallow]').click();
  await expect(row('screen').locator('.pg-how')).toContainText('Already on? Remove it with −');
  expect(await buttonCount(page)).toBeLessThanOrEqual(3);
  await dialog(page).locator('button[data-pgs="2"]').click();

  await expect(dialog(page).locator('#pg-st')).toHaveText('Choose what runs in the background');
  await expect(dialog(page).locator('[data-pgkey="desktop"]')).toHaveText('⌘Space');
  await expect(dialog(page).locator('[data-pgtog="desktop"]')).toHaveAttribute('aria-disabled', 'true'); // Accessibility not allowed yet
  expect(await buttonCount(page)).toBeLessThanOrEqual(3);
  await dialog(page).locator('button[data-pgs="3"]').click();
  await expect(dialog(page).locator('#pg-st')).toHaveText('Download a speech model');
  await expect.poll(() => calls(page, 'global_desktop_configure')).toHaveLength(1);
  const [{ settings }] = await calls(page, 'global_desktop_configure');
  expect([settings.enabled, settings.windowsEnabled, settings.openAtLogin]).toEqual([false, false, true]);

  await dialog(page).locator('[data-pgmodel="whisper_base"]').click();
  expect(await buttonCount(page)).toBeLessThanOrEqual(3);
  await dialog(page).locator('button[data-pgs="dl"]').click();
  await expect.poll(() => calls(page, 'dictation_prepare_model')).toHaveLength(1);
  expect(await calls(page, 'dictation_model_select')).toContainEqual({ modelId: 'whisper_base' });
  await expect(dialog(page).locator('[data-pgm="t"]')).toContainText('It keeps going if you close setup.');
  await dialog(page).locator('button[data-pgs="done"]').click();
  await expect(dialog(page)).toHaveCount(0);
  await expect.poll(() => page.evaluate(() => window.__saved.setupDone)).toBe(true);
  await expect(page.locator('#v-start')).toBeVisible();
  expect(problems).toEqual([]);
});

test('a shortcut chip records the next keys on this Mac, and a clash shows under its row', async ({ page }) => {
  await shell(page);
  await dialog(page).locator('button[data-pgs="2"]').click();
  await dialog(page).locator('[data-pgkey="desktop"]').click();
  await expect(dialog(page).locator('[data-pgkey="desktop"]')).toHaveText('Press keys… (Esc to cancel)');
  await page.keyboard.press('Meta+Alt+KeyK');
  await expect.poll(async () => (await calls(page, 'global_desktop_configure')).map(a => a.settings.shortcuts['launcher.open'])).toEqual([{ keyCode: 40, modifierMask: 10 }]);
  await expect(dialog(page).locator('[data-pgkey="desktop"]')).toHaveText('⌥⌘K');

  await page.evaluate(() => { window.__clash = 'Spotlight uses ⌘Space. Choose another shortcut.'; });
  await dialog(page).locator('[data-pgkey="clipboard"]').click();
  await page.keyboard.press('Meta+Space');
  await expect(dialog(page).locator('.pg-bg .err')).toHaveText('Spotlight uses ⌘Space. Choose another shortcut.');

  await dialog(page).locator('[data-pgkey="dictation"]').click();
  const before = (await calls(page, 'dictation_hotkey_configure')).length; // the dictation start-up restores the saved key
  await page.keyboard.press('ControlLeft');
  await expect.poll(async () => (await calls(page, 'dictation_hotkey_configure')).slice(before)).toEqual([{ key: 'left_control' }]);
});

test('Esc closes setup and marks it done, as 1.0.190 did', async ({ page }) => {
  await shell(page);
  await expect(dialog(page)).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(dialog(page)).toHaveCount(0);
  await expect.poll(() => page.evaluate(() => window.__saved.setupDone)).toBe(true);
});

test('under automation setup stays shut without ?setup=auto', async ({ page }) => {
  await shell(page, { path: '/' });
  await page.waitForTimeout(400);
  await expect(dialog(page)).toHaveCount(0);
});

test('on a locked Mac setup waits, and opens after activating and Continue', async ({ page }) => {
  await shell(page, { lic: 'locked' });
  await page.waitForTimeout(400);
  await expect(dialog(page)).toHaveCount(0);
  await page.locator('#v-start .deal [data-act="activate"]').click();
  await page.locator('#a-email').fill('buyer@example.com');
  await page.locator('#a-key').fill('OKIT-SECRET-KEY-1234');
  await page.locator('#a-go').click();
  await expect(page.locator('#v-activate h1')).toHaveText('OfficeKit is activated on this Mac');
  await page.waitForTimeout(300);
  await expect(dialog(page)).toHaveCount(0);
  await page.locator('#a-cont').click();
  await expect(dialog(page).locator('#pg-st')).toHaveText('What OfficeKit needs, and why');
});

test('a launch that shows the crash notice skips setup and the tour', async ({ page }) => {
  await shell(page, { path: '/?setup=auto&tour=auto', crash: { version: '1.0.190', restartEnabled: false } });
  await expect(page.locator('#sheet.on [data-ok-crash]')).toBeVisible();
  await page.waitForTimeout(600);
  await expect(dialog(page)).toHaveCount(0);
  await expect(page.locator('#tourtip.on')).toHaveCount(0);
});

test('the tour starts by itself on 1.0.190\'s rule and remembers it was seen and Don\'t show on start', async ({ page }) => {
  await shell(page, { path: '/?tour=auto', saved: { setupDone: true, setupVersion: 1 } });
  const tip = page.locator('#tourtip.on');
  await expect(tip).toBeVisible();
  await tip.locator('[data-ok-tour="dont"]').check();
  expect(await store(page, 'officekit.tour.dont_show')).toBe('true');
  await tip.locator('[data-ok-tour="dont"]').uncheck();
  expect(await store(page, 'officekit.tour.dont_show')).toBeNull();
  await tip.locator('[data-ok-tour="x"]').click();
  await expect(tip).toHaveCount(0);
  expect(await store(page, 'officekit.tour.seen_v1')).toBe('true');
  expect(await store(page, 'officekit.tour.version')).toMatch(/^\d+\.\d+\.\d+$/);
});

test('setup opened from ?setup=auto leads into the tour when it is due, once', async ({ page }) => {
  await shell(page, { path: '/?setup=auto&tour=auto' });
  await expect(page.locator('#tourtip.on')).toHaveCount(0);
  await page.keyboard.press('Escape');
  await expect(page.locator('#tourtip.on')).toBeVisible();
});

// Activating from a tool page on a locked first run: Continue goes back to the tool, setup opens over it, and closing
// setup leaves the person on that tool (it used to send them to Home and drop what they came for).
test('setup after activating from a tool page closes back to that tool, not Home', async ({ page }) => {
  await shell(page, { lic: 'locked' });
  await goTool(page, 'pdf_merge');
  await expect(page.locator('#v-tool')).toBeVisible();
  await page.locator('#getkey').click();
  await page.locator('#a-email').fill('buyer@example.com');
  await page.locator('#a-key').fill('OKIT-SECRET-KEY-1234');
  await page.locator('#a-go').click();
  await page.locator('#a-cont').click();
  await expect(dialog(page).locator('#pg-st')).toHaveText('What OfficeKit needs, and why');
  await page.keyboard.press('Escape');
  await expect(dialog(page)).toHaveCount(0);
  await page.waitForTimeout(400);
  await expect(page.locator('#v-tool')).toBeVisible();
  await expect(page.locator('#v-start')).toBeHidden();
});

// Settings › General's Run setup on a Mac that isn't activated: every setup step is a paid command, so it asks to
// activate and sends none of them.
test('Run setup on a locked Mac asks to activate and sends no paid command', async ({ page }) => {
  await shell(page, { lic: 'locked', path: '/' });
  await page.locator('[data-nav="settings"]').click();
  await page.locator('#v-settings [data-set="general"]').click();
  const run = page.locator('#v-settings [data-act="setup"]');
  if (await run.count()) await run.first().click();
  else await page.evaluate(() => ACT.setup());
  await expect(dialog(page)).toHaveCount(0);
  await expect(page.locator('#v-activate h1')).toHaveText('Activate OfficeKit');
  const sent = await page.evaluate(() => window.__calls.map(c => c[0]));
  expect(sent.filter(c => /^(global_desktop|dictation_|app_settings)/.test(c))).toEqual([]);
});

test('every tour step outlines what it speaks of and keeps its card on top, also when the window changes size', async ({ page }) => {
  await shell(page, { path: '/?tour=auto', saved: { setupDone: true, setupVersion: 1 } });
  const tip = page.locator('#tourtip.on');
  const targets = ['[data-nav="start"]', '#search', '#toolhead h1', '#toolhead h1', '#v-settings h1', '#toolhead h1', '[data-nav="activity"]'];
  const seen = target => page.evaluate(sel => {
    const el = document.querySelector(sel), card = document.querySelector('#tourtip').getBoundingClientRect(), mark = document.querySelector('#tourmark').getBoundingClientRect();
    if (!el) return 'no target';
    const words = document.createRange(); words.selectNodeContents(el); const r = (el.tagName === 'H1' ? words : el).getBoundingClientRect();
    const top = document.elementFromPoint(card.left + card.width / 2, card.top + card.height / 2);
    return { onTop: !!top && !!top.closest('#tourtip'), inWindow: card.top >= 0 && card.left >= 0 && card.bottom <= innerHeight && card.right <= innerWidth,
      outlined: r.width > 20 && Math.abs(mark.left - r.left + 6) <= 1 && Math.abs(mark.top - r.top + 6) <= 1 && Math.abs(mark.width - r.width - 12) <= 1, clear: card.top >= r.bottom };
  }, target);
  const good = { onTop: true, inWindow: true, outlined: true, clear: true };
  for (const [i, target] of targets.entries()) {
    await expect(tip).toContainText(`Step ${i + 1} of 7`);
    await expect.poll(() => seen(target), `step ${i + 1}`).toEqual(good);
    if (i === 2) { await page.setViewportSize({ width: 960, height: 640 }); await expect.poll(() => seen(target), 'smaller window').toEqual(good); }
    if (i < 6) await tip.locator('[data-ok-tour="next"]').click();
  }
});
