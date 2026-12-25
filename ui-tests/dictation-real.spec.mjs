import { expect, test } from '@playwright/test';
import { openApp, rec, serveCatalogue } from './catalogue-real.mjs';

// Push-to-talk on a stubbed shell (plan 2026-12-20-redesign-phase-f-settings, F-1): the new shell starts hold-to-dictate
// as 1.0.190's main window did (saved key, model, language, smart settings, dictionary, events, the shortcut back on),
// and each finished dictation is cleaned and pasted with 1.0.190's arguments and saved to History. A locked Mac starts nothing.
const TOOLS = [rec('voice_transcription', 'Voice Transcription', 'Audio'), rec('loan_emi', 'Loan EMI', 'Calculators')];
async function start(page, { lic = 'active', storage = {}, model = 'ready', hotkey = 'disabled', chosen = null } = {}) {
  await page.addInitScript(([lic, storage, model, hotkey, chosen]) => {
    if (!sessionStorage.getItem('seeded')) { for (const [k, v] of Object.entries(storage)) localStorage.setItem(k, v); sessionStorage.setItem('seeded', '1'); }
    Object.assign(window, { __lic: lic, __calls: [], __listeners: {}, __hotkey: hotkey, __coach: false });
    const invoke = async (cmd, args) => {
      window.__calls.push({ command: cmd, args: args === undefined ? null : JSON.parse(JSON.stringify(args)) });
      if (cmd === 'license_state') return window.__lic;
      if (cmd === 'license_status') return { device_slots_used: 1, device_slots_allowed: 3 };
      if (cmd === 'file_intake_pending') return [];
      if (window.__lic !== 'active' && !['officekit_quit', 'app_version'].includes(cmd)) throw 'license_required';
      if (cmd === 'app_settings_status') return { modelId: chosen };
      if (cmd === 'dictation_model_status') return { model_id: 'parakeet_v3', state: model, message: 'Model ready.' };
      if (cmd === 'dictation_model_select') return { model_id: args.modelId, state: model, message: 'Model ready.' };
      if (cmd === 'dictation_set_spoken_language') return args.language;
      if (cmd === 'dictation_microphone_permission' || cmd === 'dictation_accessibility_permission') return { permission: 'granted', message: 'Allowed', input_available: true };
      if (cmd === 'dictation_hotkey_status') return { key: 'left_option', state: window.__hotkey, custom_binding: null };
      if (cmd === 'dictation_hotkey_enable') { window.__hotkey = 'ready'; return { key: 'left_option', state: 'ready' }; }
      if (cmd === 'dictation_cleanup_and_paste') return { text: 'Hello OfficeKit.', app: { bundle_id: 'com.tinyspeck.slackmacgap', name: 'Slack' }, delivery_status: 'paste-requested-clipboard-retained', steps: { after_smart: 'hello OfficeKit', dictionary_changes: [], rules_text: 'Hello OfficeKit.', polished: true } };
      if (cmd === 'speech_coach_status') return { settings: { enabled: window.__coach, paused: false } };
      return null;
    };
    window.__TAURI__ = { core: { invoke }, event: { listen: async (n, fn) => { (window.__listeners[n] ||= []).push(fn); return () => {}; }, emit: async () => {} } };
  }, [lic, storage, model, hotkey, chosen]);
  await serveCatalogue(page, { tools: TOOLS });
  return openApp(page);
}
const calls = (page, cmd) => page.evaluate(c => window.__calls.filter(x => x.command === c).map(x => x.args), cmd);
const emit = (page, name, payload) => page.evaluate(([n, p]) => Promise.all((window.__listeners[n] || []).map(fn => fn({ payload: p }))), [name, payload]);
const listening = page => expect.poll(() => page.evaluate(() => (window.__listeners['dictation-transcript'] || []).length)).toBe(2);

test('at start: the saved key, model, language and smart settings go to the native side, and the shortcut comes back on', async ({ page }) => {
  const problems = await start(page, { storage: { 'officekit.dictation.hotkey': 'right_option', 'officekit.dictation.model': 'whisper_small', 'officekit.dictation.language': 'ta',
    'officekit.dictation.hotkey-enabled': 'true', 'officekit.dictation.fix-grammar': '1', 'officekit.dictation.keep-mic-ready-seconds': '5' } });
  await listening(page);
  expect(await calls(page, 'dictation_hotkey_configure')).toEqual([{ key: 'right_option' }]);
  expect(await calls(page, 'dictation_model_select')).toEqual([{ modelId: 'whisper_small' }]);
  expect(await calls(page, 'dictation_set_spoken_language')).toEqual([{ language: 'ta' }]);
  expect(await calls(page, 'dictation_set_context_options')).toEqual([{ appContext: true, fieldText: false }]);
  expect(await calls(page, 'dictation_set_streaming_commit')).toEqual([{ enabled: true }]);
  expect(await calls(page, 'dictation_set_mic_ready')).toEqual([{ readySound: false, keepSeconds: 5 }]);
  expect(await calls(page, 'dictation_set_raw_audio')).toEqual([{ enabled: false }]);
  await expect.poll(() => calls(page, 'dictation_hotkey_enable')).toHaveLength(1);
  expect(problems).toEqual([]);
});

test('a finished dictation is cleaned and pasted with the dictionary and settings, saved to History, and counted by Speech Coach', async ({ page }) => {
  await start(page, { storage: { 'officekit.dictation.dictionary.v1': JSON.stringify([{ source: 'office kit', replacement: 'OfficeKit' }, { source: '', replacement: 'Kubernetes' }]) } });
  await listening(page);
  await page.evaluate(() => { window.__coach = true; });
  await emit(page, 'dictation-transcript', { text: 'um hello office kit', audio_duration_seconds: 2.5, capture_generation: 7, capture: { recorded_seconds: 2.9, speech_seconds: 2.1, had_speech: true, level_db: -18 } });
  const paste = await calls(page, 'dictation_cleanup_and_paste');
  expect(paste).toEqual([{ text: 'um hello office kit', audioDurationSeconds: 2.5, captureGeneration: 7, dictionary: { 'office kit': 'OfficeKit' }, mode: 'smart', words: ['Kubernetes'], fixGrammar: false, appModes: {} }]);
  const history = await page.evaluate(() => JSON.parse(localStorage.getItem('officekit.dictation.history.v1')));
  expect(history[0].text).toBe('Hello OfficeKit.');
  expect(history[0].source).toBe('push-to-talk');
  expect(history[0].steps.heard).toBe('um hello office kit');
  expect(await page.evaluate(() => JSON.parse(localStorage.getItem('officekit.dictation.app-modes.v1'))[0].name)).toBe('Slack');
  await expect.poll(() => calls(page, 'speech_coach_record_session')).toHaveLength(1);
  // A failed attempt is kept with its numbers only.
  await emit(page, 'dictation-attempt-failed', { kind: 'no-speech', message: 'Nothing was heard.', capture: { recorded_seconds: 3, speech_seconds: 0, had_speech: false, level_db: -50 } });
  const after = await page.evaluate(() => JSON.parse(localStorage.getItem('officekit.dictation.history.v1')));
  expect(after[0].text).toBe('');
  expect(after[0].steps.failure.kind).toBe('no-speech');
});

test('a locked Mac starts nothing, and nothing is pasted', async ({ page }) => {
  await start(page, { lic: 'locked', storage: { 'officekit.dictation.hotkey-enabled': 'true' } });
  await page.waitForTimeout(600);
  const sent = await page.evaluate(() => window.__calls.map(c => c.command).filter(c => c.startsWith('dictation_')));
  expect(sent).toEqual([]);
  expect(await page.evaluate(() => (window.__listeners['dictation-transcript'] || []).length)).toBe(0);
});

test('the shortcut stays off when it was not turned on, or the model is not on this Mac', async ({ page }) => {
  await start(page, { model: 'missing', storage: { 'officekit.dictation.hotkey-enabled': 'true' } });
  await listening(page);
  await page.waitForTimeout(300);
  expect(await calls(page, 'dictation_hotkey_enable')).toEqual([]);
  expect(await calls(page, 'dictation_hotkey_configure')).toEqual([{ key: 'left_option' }]);
});

// 1.0.190 showed a push-to-talk failure as an error toast with Report bug (setDictationStatus → showAppFeedbackToast
// 'error', reportToastBug); a licence refusal was never a toast.
test('a push-to-talk failure shows the error toast with Report bug, which opens Help & feedback with the error', async ({ page }) => {
  const problems = await start(page);
  await listening(page);
  await emit(page, 'dictation-error', 'The microphone stopped unexpectedly.');
  const t = page.locator('#toast');
  await expect(t).toHaveClass(/on/);
  await expect(t).toContainText('The microphone stopped unexpectedly.');
  await t.locator('[data-ok-bug]').click();
  await expect(page.locator('#sheet.on h2')).toHaveText('Help & feedback');
  await expect(page.locator('#fb-desc')).toHaveValue(/The microphone stopped unexpectedly\./);
  await page.keyboard.press('Escape');
  await emit(page, 'dictation-error', 'license_required');
  await expect(t.locator('[data-ok-bug]')).toHaveCount(0);
  expect(problems).toEqual([]);
});

test('the model chosen in Settings or setup is the one used, and the spoken language is applied again after a switch', async ({ page }) => {
  await start(page, { storage: { 'officekit.dictation.model': 'whisper_small', 'officekit.dictation.language': 'ta' } });
  await listening(page);
  expect(await calls(page, 'dictation_set_spoken_language')).toHaveLength(1);
  // Another window switches the model: the native side forgets the language, so it is sent again.
  await page.evaluate(async () => {
    const invoke = window.__TAURI__.core.invoke;
    window.__TAURI__.core.invoke = async (c, a) => c === 'dictation_model_status' ? { model_id: 'whisper_medium', state: 'ready' } : invoke(c, a);
    await window.OfficeKitDictation.refreshModel();
  });
  expect(await calls(page, 'dictation_set_spoken_language')).toHaveLength(2);
  expect(await page.evaluate(() => localStorage.getItem('officekit.dictation.model'))).toBe('whisper_medium');
});

test('the choice in the app\'s own settings wins over an older one in local storage', async ({ page }) => {
  await start(page, { storage: { 'officekit.dictation.model': 'whisper_small' }, chosen: 'whisper_medium' });
  await listening(page);
  expect(await calls(page, 'dictation_model_select')).toEqual([{ modelId: 'whisper_medium' }]);
});
