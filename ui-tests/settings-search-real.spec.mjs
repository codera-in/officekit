import fs from 'node:fs';
import { expect, test } from '@playwright/test';
import { startSettings } from './settings-stub.mjs';

// ⌘K and the launcher find settings in 1.0.190's list (assets/officekit-settings-index.js), not the prototype's 13
// sample entries, and open Settings at the row, highlighted (plan 2026-12-20-redesign-phase-f-settings, F-9).
const INDEX = JSON.parse(/window\.OFFICEKIT_SETTINGS_INDEX\s*=\s*(\{[\s\S]*\});\s*$/.exec(fs.readFileSync(new URL('../assets/officekit-settings-index.js', import.meta.url), 'utf8'))[1]);
const granted = { permission: 'granted' };
const NATIVE = { dictation_microphone_permission: granted, dictation_accessibility_permission: granted, dictation_screen_recording_permission: granted, calendar_permission_status: granted };
// Every pane read, so every row is drawn.
const ALL = { ...NATIVE,
  global_desktop_status: { available: true, registrationFailures: [], settings: { enabled: true, openAtLogin: true, snippetsEnabled: true, launcherEnabled: true, launcherShowApps: true, launcherShowTools: true, launcherShowSnippets: true,
    quickCalculator: true, quickUuid: true, quickPassword: true, quickPasswordLength: 20, quickPasswordSymbols: '!', launcherFilters: {}, windowsEnabled: true, edgeDrag: false, windowGap: 8, windowSkipApps: [], shortcuts: {} } },
  capture_bar_settings: { version: 1, enabled: true, sources: { shortcut: true, folder: true, clipboard: true }, autoAction: { kind: 'none' }, closeAfterSeconds: 60, keepOriginalsDays: 30, corner: 'top-left', trimCopiedText: true, privacy: { maskStyle: 'blur', maskFaces: false, maskBarcodes: false, maskNew: false } },
  quick_controls_status: { desktops: true }, app_settings_status: { setupDone: true, glass: 'clear', temperature: 'auto' }, finder_open_in_status: true, crash_restart_status: false,
  storage_settings_get: {}, agent_helper_status: { available: true, path: '/x' }, agent_settings_read: { settings: { version: 1 }, defaults: { allowed_dirs: ['/d'], output_dir: '/o' } },
  agent_skill_status: { targets: [{ id: 'codex', label: 'Codex', path: '/s', present: true, state: 'not-installed' }] },
  ergonomics_get_state: { settings: { version: 1, corner: 'top-left', reducedMotion: false, quietHours: { enabled: true, startMinutes: 1320, endMinutes: 480 }, breaks: { enabled: true, intervalMinutes: 45, durationSeconds: 120, snoozeMinutes: 5 },
    eyes: { enabled: false, intervalMinutes: 20, durationSeconds: 20, snoozeMinutes: 5 }, water: { enabled: false, intervalMinutes: 60, durationSeconds: 0, snoozeMinutes: 5 }, posture: { enabled: false, dwellSeconds: 20, cooldownMinutes: 5, snoozeMinutes: 5 },
    meetings: { enabled: false, allCalendars: true, calendarIds: [], offerRecording: false } }, nextDue: [], pausedRemainingSeconds: null, motion: { status: 'disabled' }, calendar: { status: 'disabled' }, activitySupported: true },
  dictation_model_status: { model_id: 'parakeet_v3', state: 'ready' }, dictation_model_inventory: [], dictation_hotkey_status: { key: 'left_option', state: 'disabled' },
  speech_coach_status: { settings: { enabled: true, context: 'interview', focus: 'fillers', targetPaceMin: 120, targetPaceMax: 170, placement: 'bottom_left' } }, raw_audio_status: { count: 0, bytes: 0 } };

test('⌘K ranks settings by 1.0.190\'s list and opens Settings at the row', async ({ page }) => {
  await startSettings(page, { native: NATIVE });
  await page.keyboard.press('Meta+k');
  await page.locator('#pin').fill('dark mode');
  const res = page.locator('#presults .res').filter({ hasText: 'Settings › General' }).first();
  await expect(res).toContainText('Theme'); // "dark mode" is one of Theme's keywords, not in its label
  await res.click();
  await expect(page.locator('#v-settings .ps-hl')).toContainText('Theme');
  await page.keyboard.press('Meta+k');
  await page.locator('#pin').fill('raycast');
  await expect(page.locator('#presults')).toContainText('Launcher');
  // CodeRabbit on #130: the Temperature choice is found by its units, not only by its name (the next test opens its row).
  for (const word of ['fahrenheit', 'celsius']) {
    await page.locator('#pin').fill(word);
    await expect(page.locator('#presults .res').filter({ hasText: 'Settings › General' }).first()).toContainText('Temperature');
  }
});

test('every entry in the list opens its pane from the launcher, and the row is found', async ({ page }) => {
  test.setTimeout(120000);
  await startSettings(page, { native: ALL, api: { '/api/clipboard/global-settings': route => route.fulfill({ json: { settings: { capture_enabled: true, skip_bundle_ids: [], retention_clips: 500, retention_days: 30 } } }) } });
  const missed = [], wrong = [];
  // Where the pane words a row differently from the list, the row it lands on.
  const ROWS = { 'clipboard.panel-filter': 'Panel opens on', 'clipboard.keep-days': 'Keep for', 'launcher.password-length': 'Default length', 'launcher.shortcut': 'Shortcut',
    'dictation.history-days': 'Keep for', 'dictation.coach-pace': 'Pace zone · WPM', 'storage.safe-gb': '…or when this much can be freed safely', 'agents.output': 'Save results to' };
  for (const e of INDEX.settings) {
    await page.evaluate(id => window.__listeners['launcher-open-setting'].forEach(f => f({ payload: { settingId: id } })), e.id);
    await expect(page.locator(`#v-settings [data-set="${e.category}"][aria-current="page"], #v-settings [data-set="${e.category}"].on`).first()).toBeVisible();
    try { await page.locator('#v-settings .ps-hl').first().waitFor({ timeout: 1500 }); } catch (_) { missed.push(e.id); continue; }
    const title = await page.evaluate(() => { const b = document.querySelector('#v-settings .ps-hl b'); return b ? b.textContent.trim() : ''; });
    if (ROWS[e.id] && title !== ROWS[e.id]) wrong.push(`${e.id} → ${title}`);
    await page.evaluate(() => document.querySelectorAll('#v-settings .ps-hl').forEach(r => r.classList.toggle('ps-hl', false)));
  }
  expect(missed).toEqual([]);
  expect(wrong).toEqual([]);
});

test('the menu bar preview shows a dash, not NaN, null or Infinity, before this Mac\'s first reading', async ({ page }) => {
  await startSettings(page, { native: NATIVE, lic: 'active' });
  await page.locator('[data-nav="settings"]').click();
  await page.locator('#v-settings [data-set="menubar"]').click();
  await page.locator('#v-settings [data-mbw-on="ram"]').click();
  await page.locator('#v-settings [data-mbw-on="sensors"]').click();
  await page.locator('#v-settings [data-mbw-on="bluetooth"]').click();
  const prev = page.locator('#mbw-prev');
  await expect(prev).toContainText('—');
  await expect(prev).not.toContainText(/NaN|null|Infinity/);
});
