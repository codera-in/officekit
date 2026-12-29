import { expect, test } from '@playwright/test';
import { buttonCount } from './catalogue-real.mjs';
import { calls, openSettings, pane, startSettings, status } from './settings-stub.mjs';

// Settings › General and Storage on a stubbed shell (plan 2026-12-20-redesign-phase-f-settings, F-6): this Mac's
// startup, Finder, glass, setup and storage-check settings through 1.0.190's commands, never the sample.
const granted = { permission: 'granted' };
const NATIVE = {
  dictation_microphone_permission: granted, dictation_accessibility_permission: granted, dictation_screen_recording_permission: granted, calendar_permission_status: granted,
  global_desktop_status: 'fn:(a,w)=>({ available: true, settings: w.__desk, registrationFailures: [] })',
  global_desktop_configure: 'fn:(a,w)=>{ w.__desk = a.settings; return { available: true, settings: a.settings, registrationFailures: [] }; }',
  app_settings_status: 'fn:(a,w)=>w.__app',
  app_settings_save: 'fn:async (a,w)=>{ if (w.__appHold) await w.__appHold; if (w.__appRefuse) throw "Could not save settings"; w.__app = { ...w.__app, ...a.update }; return w.__app; }',
  finder_open_in_status: 'fn:(a,w)=>w.__finder', finder_open_in_set: 'fn:(a,w)=>{ w.__finder = a.enabled; return null; }',
  crash_restart_status: false, crash_restart_set: 'fn:()=>{ throw "Could not install the restart helper."; }',
  storage_settings_get: 'fn:(a,w)=>w.__st',
  storage_settings_set: 'fn:(a,w)=>{ if (a.settings.scope === "home") throw "The storage settings file is read-only."; w.__st = a.settings; return a.settings; }',
  storage_skip_folder_add: 'fn:(a,w)=>{ w.__st = { ...w.__st, skipFolders: [...w.__st.skipFolders, "/Volumes/Backup"] }; return w.__st; }',
};
async function start(page, opts = {}) {
  const problems = await startSettings(page, { native: NATIVE, ...opts });
  await page.evaluate(() => {
    window.__desk = { enabled: true, openAtLogin: false, shortcuts: {} };
    window.__app = { setupDone: true, setupCompletedAt: '2026-11-03', glass: 'tinted', modelId: 'parakeet_v3' };
    window.__finder = true;
    window.__st = { version: 1, autoCheck: false, frequencyDays: 30, freePercent: 15, safeGb: 50, scope: 'system', olderThanDays: 365, skipFolders: ['/Users/me/VMs'] };
  });
  return problems;
}

test('General shows this Mac\'s startup, appearance, Finder and setup, and saves each change', async ({ page }) => {
  const problems = await start(page);
  await openSettings(page, 'general');
  const p = pane(page);
  await expect(p.locator('[data-sk="desk.openAtLogin"]')).toHaveAttribute('aria-checked', 'false');
  await expect(p.locator('[data-sk="gen.crash"]')).toHaveAttribute('aria-checked', 'false');
  await expect(p.locator('[data-sk="gen.finder"]')).toHaveAttribute('aria-checked', 'true');
  await expect(p.locator('[data-sk="gen.glass"][aria-pressed="true"] b')).toHaveText('Tinted');
  await expect(page.locator('#v-settings .ps-hchip')).toHaveText('Setup done · 3 Nov 2026');
  await expect(p).toContainText('Done · 3 Nov 2026. Your choices are kept if you run it again.');
  await expect(p).not.toContainText('23 Oct 2026');
  await expect(p).toContainText('1 of 3 Macs on your license');
  expect(await buttonCount(page)).toBeLessThanOrEqual(3);

  await p.locator('[data-sk="desk.openAtLogin"]').click();
  await expect(p.locator('[data-sk="desk.openAtLogin"]')).toHaveAttribute('aria-checked', 'true');
  expect((await calls(page, 'global_desktop_configure')).at(-1).settings.openAtLogin).toBe(true);
  await p.locator('[data-sk="gen.finder"]').click();
  await expect(p.locator('[data-sk="gen.finder"]')).toHaveAttribute('aria-checked', 'false');
  expect((await calls(page, 'finder_open_in_set')).at(-1)).toEqual({ enabled: false });
  await p.locator('[data-sk="gen.glass"][data-sv="solid"]').click();
  await expect(p.locator('[data-sk="gen.glass"][aria-pressed="true"] b')).toHaveText('Solid');
  expect((await calls(page, 'app_settings_save')).at(-1)).toEqual({ update: { glass: 'solid' } });
  // A refused crash-restart change says why on its row and stays off.
  await p.locator('[data-sk="gen.crash"]').click();
  await expect(p.locator('[data-sk="gen.crash"]')).toContainText('Could not install the restart helper.');
  await expect(p.locator('[data-sk="gen.crash"]')).toHaveAttribute('aria-checked', 'false');
  expect(problems).toEqual([]);
});

test('Theme is remembered as 1.0.190 kept it, and the ? menu shows the choice', async ({ page }) => {
  await start(page, { storage: { 'officekit.theme': 'dark' } });
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
  await openSettings(page, 'general');
  const p = pane(page);
  await expect(p.locator('[data-ht="dark"]')).toHaveAttribute('aria-pressed', 'true');
  await p.locator('[data-ht="auto"]').click();
  await expect.poll(() => page.evaluate(() => localStorage.getItem('officekit.theme'))).toBe(null);
  await expect(page.locator('html')).toHaveAttribute('data-theme-preference', 'system');
  await p.locator('[data-ht="light"]').click();
  await expect.poll(() => page.evaluate(() => localStorage.getItem('officekit.theme'))).toBe('light');
  await page.locator('#helpbtn').click();
  await expect(page.locator('#helptheme [data-ht="light"]')).toHaveAttribute('aria-pressed', 'true');
});

// Settings › General › Temperature (review/temperature-unit, approved 2026-12-29): °C, °F or Follow macOS, saved by the
// shell, which gives the Weather widget and Home the same unit.
test('Temperature shows the saved unit, Follow macOS by default, and saves the one picked', async ({ page }) => {
  const problems = await start(page);
  await page.evaluate(() => { window.__app = { ...window.__app, temperature: 'auto' }; });
  await openSettings(page, 'general');
  const p = pane(page), unit = p.locator('[data-sk="gen.temperature"]');
  await expect(unit).toHaveText(['°C', '°F', 'Follow macOS']);
  await expect(p.locator('[data-sk="gen.temperature"][aria-pressed="true"]')).toHaveText('Follow macOS');
  await expect(p).toContainText('How the Weather widget and Home show the temperature.');
  expect(await buttonCount(page)).toBeLessThanOrEqual(3);
  await p.locator('[data-sk="gen.temperature"][data-sv="fahrenheit"]').click();
  await expect(p.locator('[data-sk="gen.temperature"][aria-pressed="true"]')).toHaveText('°F');
  expect((await calls(page, 'app_settings_save')).at(-1)).toEqual({ update: { temperature: 'fahrenheit' } });
  await p.locator('[data-sk="gen.temperature"][data-sv="celsius"]').click();
  await expect(p.locator('[data-sk="gen.temperature"][aria-pressed="true"]')).toHaveText('°C');
  expect((await calls(page, 'app_settings_save')).at(-1)).toEqual({ update: { temperature: 'celsius' } });
  // The choice already made sends nothing; a refused save says so and keeps the old choice pressed.
  const saves = (await calls(page, 'app_settings_save')).length;
  await p.locator('[data-sk="gen.temperature"][data-sv="celsius"]').click();
  expect(await calls(page, 'app_settings_save')).toHaveLength(saves);
  await page.evaluate(() => { window.__appRefuse = true; });
  await p.locator('[data-sk="gen.temperature"][data-sv="fahrenheit"]').click();
  await expect(p).toContainText('The temperature unit could not be changed. Try again.');
  await expect(p.locator('[data-sk="gen.temperature"][aria-pressed="true"]')).toHaveText('°C');
  expect(problems).toEqual([]);
});

// CodeRabbit on #130: a choice made while a save is running is not lost, and the row goes when the Mac is deactivated.
test('Temperature keeps the last choice made while a save runs, and hides when the Mac is deactivated', async ({ page }) => {
  const problems = await start(page);
  // Follow macOS → °F → back to Follow macOS while the °F save is held: the return to the saved unit is the one an
  // unserialised handler drops (it compares with the saved value, still Follow macOS) and ends at °F (CodeRabbit on #130).
  await page.evaluate(() => { window.__app = { ...window.__app, temperature: 'auto' }; window.__appHold = new Promise(r => { window.__release = r; }); });
  await openSettings(page, 'general');
  const p = pane(page), pressed = p.locator('[data-sk="gen.temperature"][aria-pressed="true"]');
  await expect(pressed).toHaveText('Follow macOS');
  await p.locator('[data-sk="gen.temperature"][data-sv="fahrenheit"]').click();
  await p.locator('[data-sk="gen.temperature"][data-sv="auto"]').click({ force: true });
  expect((await calls(page, 'app_settings_save')).map(c => c.update.temperature)).toEqual(['fahrenheit']);
  await page.evaluate(() => { window.__appHold = null; window.__release(); });
  // The second choice is saved once the first save is done, not dropped.
  await expect.poll(async () => (await calls(page, 'app_settings_save')).map(c => c.update.temperature)).toEqual(['fahrenheit', 'auto']);
  await expect.poll(() => page.evaluate(() => window.__app.temperature)).toBe('auto');
  await expect(pressed).toHaveText('Follow macOS');
  await page.evaluate(() => { window.__lic = 'locked'; for (const fn of window.__listeners['license-state-changed'] || []) fn({ payload: 'locked' }); });
  await expect(p.locator('[data-sk="gen.temperature"]')).toHaveCount(0);
  expect(problems).toEqual([]);
});

test('a locked Mac reads no General setting and the free list matches the notice', async ({ page }) => {
  await start(page, { lic: 'locked' });
  await openSettings(page, 'general');
  const p = pane(page);
  await expect(p).toContainText('This Mac’s readings, the calculators, unit converters, QR code and most developer tools are free');
  // The Home background choice is this app's own preference (localStorage), not a Mac setting, so it stays usable.
  await expect(p.locator('[data-sk]:not([data-sk="gen.home_weather"])')).toHaveCount(0);
  await expect(p).toContainText('Read and changed once OfficeKit is activated.');
  const sent = await page.evaluate(() => window.__calls.map(c => c.command));
  expect(sent.filter(c => /^(app_settings|finder_open_in|crash_restart|global_desktop|storage_settings)/.test(c))).toEqual([]);
});

test('Storage shows the saved check settings and saves each change; a refusal reloads the file', async ({ page }) => {
  await start(page);
  await openSettings(page, 'storage');
  const p = pane(page);
  await expect(p.locator('[data-sk="st.autoCheck"]')).toHaveAttribute('aria-checked', 'false');
  await expect(p.locator('[data-sk="st.frequencyDays"]')).toHaveValue('30');
  await expect(p.locator('[data-sk="st.frequencyDays"]')).toBeDisabled();
  await expect(p.locator('[data-sk="st.olderThanDays"]')).toHaveValue('365');
  await expect(p).toContainText('1 folder');
  expect(await buttonCount(page)).toBeLessThanOrEqual(3);
  await p.locator('[data-sk="st.autoCheck"]').click();
  await expect(p.locator('[data-sk="st.frequencyDays"]')).toBeEnabled();
  expect((await calls(page, 'storage_settings_set')).at(-1).settings.autoCheck).toBe(true);
  await p.locator('[data-sk="st.safeGb"]').selectOption('20');
  await expect.poll(async () => (await calls(page, 'storage_settings_set')).at(-1).settings.safeGb).toBe(20);
  await p.locator('[data-sk="st.scope"]').selectOption('home');
  await expect(status(page)).toHaveText('The storage settings file is read-only.');
  await expect(p.locator('[data-sk="st.scope"]')).toHaveValue('system');
  await p.locator('[data-ps-exp="skip"]').click();
  await p.locator('[data-sk="st.skip.add"]').click();
  await expect(p).toContainText('/Volumes/Backup');
  await p.locator('[data-sk="st.skip.rm"][data-v="/Users/me/VMs"]').click();
  await expect.poll(async () => (await calls(page, 'storage_settings_set')).at(-1).settings.skipFolders).toEqual(['/Volumes/Backup']);
});

// license_gate.rs classes every permission request and read as Paid: a Mac that isn't activated sends none of them,
// and Allow asks to activate instead.
test('a locked Mac sends no permission command from Settings › Permissions; Allow asks to activate', async ({ page }) => {
  await start(page, { lic: 'locked' });
  await openSettings(page, 'permissions');
  const allow = page.locator('#v-settings [data-pgallow]').first();
  if (await allow.count()) {
    await allow.click();
    await expect(page.locator('#v-activate h1')).toHaveText('Activate OfficeKit');
  }
  const sent = await page.evaluate(() => window.__calls.map(c => c.command));
  expect(sent.filter(c => /permission/.test(c))).toEqual([]);
});
