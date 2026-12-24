import { expect, test } from '@playwright/test';
import { buttonCount } from './catalogue-real.mjs';
import { calls, openSettings, pane, startSettings, status } from './settings-stub.mjs';

// Settings › Dictation and Permissions on a stubbed shell (plan 2026-12-20-redesign-phase-f-settings, F-2/F-3): the pane
// shows this Mac's key, model, smart settings, dictionary and Speech Coach, never the prototype's sample, and every
// change goes through the command 1.0.190 used, with its messages; a failed change is put back.
const granted = { permission: 'granted', message: 'Allowed', input_available: true };
const NATIVE = {
  dictation_model_status: { model_id: 'whisper_medium', state: 'ready', message: 'Model ready.' },
  dictation_model_inventory: [{ model_id: 'whisper_medium', model: 'Whisper Medium', state: 'ready', size_bytes: 1610612736 }],
  dictation_microphone_permission: granted, dictation_accessibility_permission: granted,
  dictation_screen_recording_permission: { permission: 'denied' }, calendar_permission_status: { permission: 'undetermined' },
  dictation_hotkey_status: 'fn:(a,w)=>({ key: w.__key || "right_option", state: w.__hk || "disabled", custom_binding: w.__bind || null })',
  dictation_hotkey_enable: 'fn:(a,w)=>{ w.__hk="ready"; return { key: "right_option", state: "ready" }; }',
  dictation_hotkey_disable: 'fn:(a,w)=>{ w.__hk="disabled"; return null; }',
  dictation_hotkey_configure: 'fn:(a,w)=>{ w.__key=a.key; return null; }',
  dictation_hotkey_configure_custom: 'fn:(a,w)=>{ w.__key="custom"; w.__bind=a; return null; }',
  dictation_set_spoken_language: 'fn:a=>a.language',
  speech_coach_status: { settings: { enabled: true, paused: false, context: 'interview', focus: 'fillers', targetPaceMin: 120, targetPaceMax: 170, placement: 'bottom_left', overlayVisible: false } },
  raw_audio_status: { count: 0, bytes: 0 },
};

test('opens on this Mac\'s dictation settings, never the sample', async ({ page }) => {
  const problems = await startSettings(page, { native: NATIVE, storage: { 'officekit.dictation.hotkey': 'right_option', 'officekit.dictation.fix-grammar': '1', 'officekit.dictation.dictionary.v1': JSON.stringify([{ source: 'cube nettis', replacement: 'Kubernetes' }]) } });
  await openSettings(page, 'dictation');
  const p = pane(page);
  await expect(p.locator('[data-sk="dict.key"]')).toHaveValue('right_option');
  await expect(p.locator('[data-sk="dict.on"]')).toHaveAttribute('aria-checked', 'false');
  await expect(p.locator('[data-sk="dict.model"]')).toHaveValue('whisper_medium');
  await expect(p.locator('[data-sk="dict.out"] option[value="en"]')).toBeEnabled();
  await expect(p.locator('[data-sk="dict.lang"]')).toBeEnabled();
  await expect(p.locator('[data-sk="dict.smart.fixGrammar"]')).toHaveAttribute('aria-checked', 'true');
  await expect(p.locator('[data-sk="dict.smart.fieldText"]')).toHaveAttribute('aria-checked', 'false');
  await expect(p.locator('[data-sk="coach.context"]')).toHaveValue('interview');
  await expect(p.locator('[data-sk="coach.pace"]')).toHaveValue('120-170');
  await expect(p.locator('[data-sk="coach.overlayVisible"]')).toHaveAttribute('aria-checked', 'false');
  await expect(p).toContainText('1 of 256 terms');
  await expect(p).toContainText('Often misheard as “cube nettis”');
  await expect(p).not.toContainText('Prea'); // the sample dictionary
  await expect(p.locator('.pperapp')).toHaveCount(0); // the sample per-app list
  await expect(p).not.toContainText('Prototype:');
  await expect(p).toContainText('No apps yet.');
  await expect(p).toContainText('Whisper Medium · 1.61 GB');
  expect(await buttonCount(page)).toBeLessThanOrEqual(3);
  expect(problems).toEqual([]);
});

test('the shortcut switch, key, language and smart settings go through 1.0.190\'s commands', async ({ page }) => {
  await startSettings(page, { native: NATIVE });
  await openSettings(page, 'dictation');
  const p = pane(page);
  await p.locator('[data-sk="dict.on"]').click();
  await expect(p.locator('[data-sk="dict.on"]')).toHaveAttribute('aria-checked', 'true');
  expect(await calls(page, 'dictation_hotkey_enable')).toHaveLength(1);
  expect(await page.evaluate(() => localStorage.getItem('officekit.dictation.hotkey-enabled'))).toBe('true');
  await expect(p.locator('[data-sk="dict.key"]')).toBeDisabled();
  await p.locator('[data-sk="dict.on"]').click();
  await expect(p.locator('[data-sk="dict.on"]')).toHaveAttribute('aria-checked', 'false');
  await p.locator('[data-sk="dict.key"]').selectOption('left_control');
  await expect(status(page)).toHaveText('Left Control is your push-to-talk key on this Mac.');
  expect((await calls(page, 'dictation_hotkey_configure')).at(-1)).toEqual({ key: 'left_control' });
  await p.locator('[data-sk="dict.lang"]').selectOption('ta');
  expect((await calls(page, 'dictation_set_spoken_language')).at(-1)).toEqual({ language: 'ta' });
  expect(await page.evaluate(() => localStorage.getItem('officekit.dictation.language'))).toBe('ta');
  await p.locator('[data-sk="dict.smart.fieldText"]').click();
  await expect(p.locator('[data-sk="dict.smart.fieldText"]')).toHaveAttribute('aria-checked', 'true');
  expect((await calls(page, 'dictation_set_context_options')).at(-1)).toEqual({ appContext: true, fieldText: true });
  await p.locator('[data-sk="dict.smart.keepMicReadySeconds"]').selectOption('30');
  expect((await calls(page, 'dictation_set_mic_ready')).at(-1)).toEqual({ readySound: false, keepSeconds: 30 });
  await p.locator('[data-sk="coach.placement"]').selectOption('top_right');
  await expect.poll(async () => (await calls(page, 'speech_coach_configure')).at(-1)?.settings.placement).toBe('top_right');
});

test('a smart setting the native side refuses is put back and says so', async ({ page }) => {
  await startSettings(page, { native: NATIVE });
  await openSettings(page, 'dictation');
  await page.evaluate(() => { window.__fail.dictation_set_streaming_commit = 'nope'; });
  const sw = pane(page).locator('[data-sk="dict.smart.fasterResults"]');
  await sw.click();
  await expect(status(page)).toHaveText('That setting could not be changed, so it stays as it was. Dictation keeps working.');
  await expect(sw).toHaveAttribute('aria-checked', 'true');
  expect(await page.evaluate(() => localStorage.getItem('officekit.dictation.faster-results'))).toBe('1');
});

test('a custom shortcut is recorded with 1.0.190\'s rules; the dictionary adds and removes words', async ({ page }) => {
  await startSettings(page, { native: NATIVE });
  await openSettings(page, 'dictation');
  const p = pane(page);
  await p.locator('[data-sk="dict.key"]').selectOption('custom');
  await p.locator('[data-sk="dict.custom"]').click();
  await page.keyboard.press('KeyD');
  await expect(status(page)).toHaveText('Add a modifier key, or use F13–F20 alone to avoid starting dictation while typing.');
  await page.keyboard.press('Meta+KeyQ');
  await expect(status(page)).toHaveText('That combination is reserved by macOS. Choose another key combination.');
  await page.keyboard.press('Control+Alt+KeyD');
  await expect(status(page)).toHaveText('Control + Option + D is your push-to-talk shortcut on this Mac.');
  expect((await calls(page, 'dictation_hotkey_configure_custom')).at(-1)).toEqual({ keyCode: 2, modifierMask: 3, label: 'Control + Option + D' });
  await p.locator('[data-sk="dict.addw"]').fill('OfficeKit');
  await p.locator('[data-sk="dict.adds"]').fill('office kit');
  await p.locator('[data-sk="dict.add"]').click();
  await expect(status(page)).toHaveText('Saved on this Mac.');
  await expect(p).toContainText('1 of 256 terms');
  expect((await calls(page, 'dictation_set_vocabulary')).at(-1)).toEqual({ terms: ['OfficeKit'] });
  await p.locator('[data-sk="dict.add"]').click();
  await expect(status(page)).toHaveText('A word or phrase is required.');
  await p.locator('[data-sk="dict.rm"]').click();
  await expect(status(page)).toHaveText('Term removed.');
  await expect(p).toContainText('0 of 256 terms');
});

test('Permissions are read from macOS; Allow asks macOS and reads again', async ({ page }) => {
  await startSettings(page, { native: { ...NATIVE, calendar_permission_request: 'fn:(a,w)=>{ w.__n.calendar_permission_status={permission:"granted"}; return null; }' } });
  await openSettings(page, 'permissions');
  const row = id => pane(page).locator(`[data-perm="${id}"]`);
  await expect(row('microphone')).toContainText('Allowed');
  await expect(row('screen')).toContainText('Not allowed');
  await expect(row('calendar')).toContainText('Not asked yet');
  await row('calendar').locator('[data-pgallow]').click();
  await expect(row('calendar')).toContainText('Allowed');
  expect(await calls(page, 'calendar_permission_request')).toHaveLength(1);
  await expect(page.locator('#v-settings [data-set="permissions"] .ps-need')).toHaveText('1 needed');
});

test('a locked Mac can look but changes nothing', async ({ page }) => {
  await startSettings(page, { lic: 'locked', native: NATIVE });
  await openSettings(page, 'dictation');
  await expect(pane(page).locator('.ro-line')).toBeVisible();
  await pane(page).locator('[data-sk="dict.smart.fixGrammar"]').click();
  await expect(page.getByRole('heading', { name: 'Activate OfficeKit' })).toBeVisible(); // asks to activate
  expect(await page.evaluate(() => localStorage.getItem('officekit.dictation.fix-grammar'))).toBe(null);
  expect(await page.evaluate(() => window.__calls.map(c => c.command).filter(c => c.startsWith('dictation_')))).toEqual([]);
});

test('Meetings: asking when a call ends and the summary are kept on this Mac, and a Mac without Apple Intelligence says so', async ({ page }) => {
  await startSettings(page, { native: { ...NATIVE, dictation_polish_available: false } });
  await openSettings(page, 'dictation');
  const p = pane(page), ask = p.locator('[data-sk="dict.smart.askWhenCallEnds"]'), summary = p.locator('[data-sk="dict.smart.appleSummary"]');
  await expect(ask).toHaveAttribute('aria-checked', 'true');
  await expect(summary).toHaveValue('apple');
  await expect(p).toContainText('It is not available on this Mac right now, so Basic is used.');
  await ask.click();
  await expect(ask).toHaveAttribute('aria-checked', 'false');
  await summary.selectOption('basic');
  const kept = k => page.evaluate(x => localStorage.getItem(x), k);
  await expect.poll(() => kept('officekit.dictation.ask-when-call-ends')).toBe('0');
  await expect.poll(() => kept('officekit.dictation.apple-meeting-summary')).toBe('0');
  await expect(summary).toHaveValue('basic');
});

for (const [words, label] of [['call ends', 'Ask to stop when a call ends'], ['meeting summary', 'Meeting summary']]) test(`⌘K finds “${label}” and opens Settings › Dictation`, async ({ page }) => {
  await startSettings(page, { native: NATIVE });
  await page.keyboard.press('Meta+k');
  await page.locator('#pin').fill(words);
  await page.locator('#presults .res').filter({ hasText: label }).first().click();
  await expect(page.locator('#v-settings h1')).toHaveText(/Dictation/);
  await expect(page.locator('#v-settings .ps-hl')).toContainText(label);
});
