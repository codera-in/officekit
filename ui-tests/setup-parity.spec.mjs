import { expect, test } from '@playwright/test';
import { READY, calls as audioCalls, open as audioOpen, start as audioStart } from './audio-shell.mjs';
import { buttonCount, openApp, serveCatalogue } from './catalogue-real.mjs';

// What the parked first-run-setup spec held that ui-tests/setup-real.spec.mjs does not: access already allowed, what
// each access is for, the tools that follow the access, skipping the model, a download left running, and setup run
// again. The shell is stubbed; every invoke is logged in __calls.
const DESK = { enabled: false, windowsEnabled: false, openAtLogin: false, shortcuts: { 'launcher.open': { keyCode: 49, modifierMask: 8 }, 'clipboard.history': { keyCode: 9, modifierMask: 10 }, 'window.left-half': { keyCode: 123, modifierMask: 3 } } };
async function shell(page, { perm = {}, desk = DESK, saved = { setupDone: false, setupVersion: 1 }, model = 'missing', path = '/?setup=auto' } = {}) {
  await page.addInitScript(([perm, desk, saved, model]) => {
    Object.assign(window, { __calls: [], __saved: saved, __desk: desk, __modelState: model,
      __perm: { microphone: 'undetermined', accessibility: 'undetermined', screen: 'undetermined', calendar: 'undetermined', ...perm } });
    // A permission command names its access; one with "request" in it asks macOS, which says yes here.
    const which = cmd => /permission|calendar_/.test(cmd) && !/open_permission_settings/.test(cmd) ? ['microphone', 'accessibility', 'screen', 'calendar'].find(k => cmd.includes(k)) : null;
    const answers = {
      crash_notice_pending: () => null,
      license_state: () => 'active',
      license_status: () => null,
      app_settings_status: () => window.__saved,
      app_settings_save: a => { window.__saved = { ...window.__saved, ...a.update, setupVersion: 1 }; return window.__saved; },
      global_desktop_status: () => ({ settings: window.__desk }),
      global_desktop_configure: a => { window.__desk = a.settings; return { settings: a.settings }; },
      dictation_hotkey_status: () => ({ state: 'disabled', key: 'right_option' }),
      dictation_hotkey_configure: () => ({ state: 'disabled', key: 'right_option' }),
      dictation_model_status: () => ({ model_id: window.__model || 'parakeet_v3', state: window.__prep ? 'preparing' : window.__modelState, message: '', progress: window.__prep ? { fraction: 0.4, bytes_downloaded: 60000000, bytes_total: 150000000 } : null }),
      dictation_model_select: a => { window.__model = a.modelId; return { model_id: a.modelId, state: 'missing', message: '' }; },
      dictation_prepare_model: () => { window.__prep = true; return new Promise(() => {}); },
    };
    const invoke = async (cmd, args) => {
      window.__calls.push([cmd, args === undefined ? null : JSON.parse(JSON.stringify(args))]);
      const access = which(cmd);
      if (access && /request/.test(cmd)) { window.__perm[access] = 'granted'; return { permission: 'granted' }; }
      if (access) return { permission: window.__perm[access] };
      return answers[cmd] ? answers[cmd](args) : null;
    };
    window.__TAURI__ = { core: { invoke }, event: { listen: async () => () => {}, emit: async () => {} } };
  }, [perm, desk, saved, model]);
  await serveCatalogue(page);
  return openApp(page, path);
}
const calls = (page, cmd) => page.evaluate(c => window.__calls.filter(x => x[0] === c).map(x => x[1]), cmd);
const names = page => page.evaluate(() => window.__calls.map(x => x[0]));
const dialog = page => page.locator('#setup.on');
const row = (page, id) => dialog(page).locator(`[data-permission-row="${id}"]`);

const toStep = async (page, n) => { for (let i = 2; i <= n; i++) await dialog(page).locator(`button[data-pgs="${i}"]`).click(); };

test('the access step says what each access is for, asks macOS one at a time, and shows Allowed with nothing to press', async ({ page }) => {
  const problems = await shell(page, { perm: { calendar: 'granted' } });
  await expect(dialog(page).locator('#pg-st')).toHaveText('What OfficeKit needs, and why');
  await expect(dialog(page).locator('[data-permission-row] .pg-prow b')).toHaveText(['Microphone', 'App control', 'Screen Recording', 'Calendar']);
  await expect(row(page, 'microphone').locator('em')).toHaveText(['Speech to text', 'Speech Coach', 'Listen In', 'Meeting Recorder']);
  await expect(row(page, 'accessibility').locator('em')).toHaveText(['Launcher paste', 'Clipboard paste', 'Snippet expansion', 'Window layouts', 'Typing dictation into other apps']);
  // Already allowed: the word, and no link.
  await expect(row(page, 'calendar')).toContainText('Allowed');
  await expect(row(page, 'calendar').locator('[data-pgallow]')).toHaveCount(0);
  // The row links are not counted buttons; the page has Continue alone.
  expect(await buttonCount(page)).toBe(1);
  const before = (await names(page)).filter(n => /request/.test(n));
  await row(page, 'microphone').locator('[data-pgallow]').click();
  await expect(row(page, 'microphone')).toContainText('Allowed');
  await expect(row(page, 'microphone').locator('[data-pgallow]')).toHaveCount(0);
  expect((await names(page)).filter(n => /request/.test(n)).slice(before.length)).toEqual(['dictation_request_microphone_permission']);
  await expect(row(page, 'screen').locator('[data-pgallow]')).toHaveText('Allow');
  expect(problems).toEqual([]);
});

test('the tools follow the access: one whose access is missing cannot be switched on, and leaving the step applies the rest', async ({ page }) => {
  await shell(page, { perm: { accessibility: 'granted' } });
  await toStep(page, 2);
  const sw = id => dialog(page).locator(`[data-pgtog="${id}"]`);
  await expect(sw('desktop')).toHaveAttribute('aria-checked', 'true');
  await expect(sw('windows')).toHaveAttribute('aria-checked', 'true');
  await expect(sw('dictation')).toHaveAttribute('aria-disabled', 'true');
  await expect(sw('dictation')).toHaveAttribute('aria-checked', 'false');
  await expect(dialog(page).locator('.pg-bg', { hasText: 'Speech to text' })).toContainText('Needs Microphone');
  await sw('dictation').click({ force: true });
  await expect(sw('dictation')).toHaveAttribute('aria-checked', 'false');
  expect(await buttonCount(page)).toBeLessThanOrEqual(3);
  await dialog(page).locator('button[data-pgs="3"]').click();
  await expect(dialog(page).locator('#pg-st')).toHaveText('Download a speech model');
  await expect.poll(() => calls(page, 'global_desktop_configure')).toHaveLength(1);
  const [{ settings }] = await calls(page, 'global_desktop_configure');
  expect([settings.enabled, settings.windowsEnabled, settings.openAtLogin]).toEqual([true, true, true]);
});

test('the model step offers the eleven models with the recommended one chosen; Skip for now downloads nothing and marks setup done', async ({ page }) => {
  await shell(page);
  await toStep(page, 3);
  await expect(dialog(page).locator('[role="radio"]')).toHaveCount(11); // eight, and the three models of 2026-12-25 (ui-tests/speech-models-real.spec.mjs)
  await expect(dialog(page).locator('[data-pgmodel="parakeet_v3"]')).toHaveAttribute('aria-checked', 'true');
  await expect(dialog(page).locator('button[data-pgs="dl"]')).toBeEnabled();
  expect(await buttonCount(page)).toBe(1);
  await dialog(page).locator('a[data-pgs="done"]').click();
  await expect(dialog(page)).toHaveCount(0);
  await expect.poll(() => page.evaluate(() => window.__saved.setupDone)).toBe(true);
  expect(await calls(page, 'dictation_prepare_model')).toEqual([]);
});

test('a download left running shows its progress, survives Finish, and setup opened again offers Finish, not a second download', async ({ page }) => {
  await shell(page);
  await toStep(page, 3);
  await dialog(page).locator('[data-pgmodel="whisper_small"]').click();
  await dialog(page).locator('button[data-pgs="dl"]').click();
  await expect(dialog(page).locator('[data-pgm="t"]')).toContainText('Downloading… 40%');
  await expect(dialog(page).locator('[data-pgm="t"]')).toContainText('It keeps going if you close setup.');
  expect(await calls(page, 'dictation_model_select')).toContainEqual({ modelId: 'whisper_small' });
  await expect(dialog(page).locator('button[data-pgs="dl"]')).toHaveCount(0);
  await dialog(page).locator('button[data-pgs="done"]').click();
  await expect(dialog(page)).toHaveCount(0);
  await expect.poll(() => page.evaluate(() => window.__saved.setupDone)).toBe(true);
  // Run setup again from Settings › General.
  await page.locator('.tbar [data-nav="settings"]').click();
  await page.locator('#v-settings [data-set="general"]').click();
  await page.locator('#v-settings').getByText('Run setup', { exact: false }).last().click();
  await expect(dialog(page)).toBeVisible();
  await toStep(page, 3);
  await expect(dialog(page).locator('#pg-st')).toHaveText('Download a speech model');
  await expect(dialog(page).locator('button[data-pgs="dl"]')).toHaveCount(0);
  await expect(dialog(page).locator('button[data-pgs="done"]')).toHaveText('Finish');
  expect(await calls(page, 'dictation_prepare_model')).toHaveLength(1);
});

test('setup run again starts from what is on now, with the keys this Mac has', async ({ page }) => {
  const desk = { enabled: true, windowsEnabled: false, openAtLogin: false, shortcuts: { 'launcher.open': { keyCode: 49, modifierMask: 8 }, 'clipboard.history': { keyCode: 9, modifierMask: 10 }, 'window.left-half': { keyCode: 123, modifierMask: 3 } } };
  await shell(page, { perm: { accessibility: 'granted', microphone: 'granted' }, desk, saved: { setupDone: true, setupVersion: 1 }, model: 'ready' });
  await toStep(page, 2);
  const sw = id => dialog(page).locator(`[data-pgtog="${id}"]`);
  await expect(sw('desktop')).toHaveAttribute('aria-checked', 'true');
  await expect(sw('windows')).toHaveAttribute('aria-checked', 'false');
  await expect(dialog(page).locator('[data-pglogin]')).not.toBeChecked();
  await expect(dialog(page).locator('[data-pgkey="desktop"]')).toHaveText('⌘Space');
  await dialog(page).locator('button[data-pgs="3"]').click();
  await expect(dialog(page).locator('[data-pgm="t"]')).toHaveText('Model ready. Speech to text works offline.');
  await expect(dialog(page).locator('button[data-pgs="done"]')).toHaveText('Finish');
});

test('Speech to text switched on in setup before a model is on this Mac shows as on in Settings, waiting for the model, and in setup run again', async ({ page }) => {
  await shell(page, { perm: { accessibility: 'granted', microphone: 'granted' } });
  await toStep(page, 2);
  const speech = dialog(page).locator('[data-pgtog="dictation"]');
  await expect(speech).toHaveAttribute('aria-disabled', 'false');
  if (await speech.getAttribute('aria-checked') !== 'true') await speech.click();
  await expect(speech).toHaveAttribute('aria-checked', 'true');
  await dialog(page).locator('button[data-pgs="3"]').click();
  await dialog(page).locator('a[data-pgs="done"]').click();
  await expect(dialog(page)).toHaveCount(0);
  await page.locator('.tbar [data-nav="settings"]').click();
  await page.locator('#v-settings [data-set="dictation"]').click();
  const row = page.locator('#v-settings [data-sk="dict.on"]');
  await expect(row).toHaveAttribute('aria-checked', 'true');
  await expect(row).toContainText('The shortcut will turn on as soon as the speech model is ready and access is allowed.');
  await page.locator('#v-settings [data-set="general"]').click();
  await page.locator('#v-settings [data-act="setup"]').click();
  await toStep(page, 2);
  await expect(dialog(page).locator('[data-pgtog="dictation"]')).toHaveAttribute('aria-checked', 'true');
});

test('an audio tool whose microphone was refused: the setup row opens System Settings instead of asking again', async ({ page }) => {
  await audioStart(page, { native: { ...READY, mic: { permission: 'denied' } } });
  await audioOpen(page, 'Voice Transcription');
  const link = page.locator('#v-tool [data-audperm="microphone"]');
  await expect(page.locator('#v-tool .pg-stt')).toHaveText('1 step before you can record');
  await expect(link).toHaveText(/System Settings/);
  await link.click();
  await expect.poll(() => audioCalls(page, 'dictation_open_permission_settings')).toEqual([{ kind: 'microphone' }]);
  expect(await audioCalls(page, 'dictation_request_microphone_permission')).toEqual([]);
  expect(await buttonCount(page)).toBeLessThanOrEqual(3);
});

test('first time is decided from the saved file, and an earlier install\'s setup carries over once', async ({ page }) => {
  await shell(page, { saved: { setupDone: false, setupVersion: 0 }, path: '/' });
  const done = () => page.evaluate(() => OfficeKitSettingsCode.setup.isDone());
  expect(await done()).toBe(false);
  // 1.0.190 and earlier kept the answer in this window's storage: it is written to the saved file the first time it is read.
  await page.evaluate(() => localStorage.setItem('officekit.setup.done_v1', 'true'));
  expect(await done()).toBe(true);
  expect(await page.evaluate(() => window.__saved.setupDone)).toBe(true);
  expect((await page.evaluate(() => window.__calls.filter(c => c[0] === 'app_settings_save'))).map(c => c[1].update.setupDone)).toEqual([true]);
  await page.evaluate(() => localStorage.removeItem('officekit.setup.done_v1'));
  expect(await done()).toBe(true);
  // Settings › General says so.
  await page.locator('.tbar [data-nav="settings"]').click();
  await expect(page.locator('#v-settings h1')).toContainText('Setup done');
});
