import { expect, test } from '@playwright/test';
import { READY, calls, fire, open, start, v } from './audio-shell.mjs';
import { buttonCount } from './catalogue-real.mjs';
import { calls as settingsCalls, openSettings, pane, startSettings } from './settings-stub.mjs';

// The dictation gaps of docs/parity/test-migration/node-media-images-dictation.md (Gaps › Dictation), closed on
// 2026-12-25, as a person meets them. Push-to-talk is native, so its events are fired by hand on the stubbed shells.
const listening = page => expect.poll(() => page.evaluate(() => (window.__listeners['dictation-transcript'] || []).length)).toBeGreaterThan(0);
const heard = { text: 'hello from the desk', audio_duration_seconds: 2, capture_generation: 1 };
const paste = (page, delivery) => page.evaluate(d => { window.__fn.dictation_cleanup_and_paste = () => ({ text: 'Hello from the desk.', delivery_status: d }); }, delivery);
const tab = (page, name) => v(page).locator(`[data-ttab="${name}"]`).click();

test('the Record card says what became of a push-to-talk paste and where the transcript is kept; a failure is the popup only', async ({ page }) => {
  const { problems } = await start(page);
  await listening(page);
  await open(page, 'Voice Transcription');
  const line = v(page).locator('[data-audpttmsg]');
  await expect(line).toHaveCount(1);
  await expect(line).toBeHidden(); // nothing was dictated yet, so the line takes no room

  await paste(page, 'paste-failed-transcript-retained');
  await fire(page, 'dictation-transcript', heard);
  await expect(line).toHaveText('Paste failed. Your complete transcript is kept in History; copy it from there.');
  await expect(line).toBeVisible();
  await expect(line).toHaveAttribute('role', 'status');
  expect(await buttonCount(page)).toBeLessThanOrEqual(3);

  // The transcript is where the line says, and the line is still there on the way back.
  await tab(page, 'History');
  await expect(v(page).locator('.pg-hlist')).toContainText('Hello from the desk.');
  await expect(v(page).locator('[aria-label="Copy transcript"]')).toHaveCount(1);
  await tab(page, 'Record');
  await expect(line).toHaveText('Paste failed. Your complete transcript is kept in History; copy it from there.');

  for (const [delivery, words] of [
    ['permission-required-transcript-retained', 'Paste permission is required. Your complete transcript is kept in History.'],
    ['target-changed-clipboard-retained', 'The target app changed. Your complete transcript is on the clipboard; paste it at the intended cursor.'],
    ['paste-requested-clipboard-retained', 'Paste requested. The complete transcript remains on the clipboard if the target app needs more time.'],
  ]) {
    await paste(page, delivery);
    await fire(page, 'dictation-transcript', heard);
    await expect(line).toHaveText(words);
  }
  await expect(v(page)).not.toContainText(/pasted into the focused app|preserved here/i);

  // A cleanup that fails is an error popup; the card does not repeat it.
  await page.evaluate(() => { delete window.__fn.dictation_cleanup_and_paste; window.__fail.dictation_cleanup_and_paste = 'Local transcript cleanup failed'; });
  await fire(page, 'dictation-transcript', heard);
  await expect(line).toBeHidden();
  await expect(page.getByText('Local transcript cleanup failed').first()).toBeVisible();
  expect(await calls(page, 'dictation_cleanup_and_paste')).toHaveLength(5);
  expect(problems).toEqual([]);
});

test('the Record card follows the live words of a push-to-talk dictation, without redrawing the page, and gives way to the outcome', async ({ page }) => {
  const { problems } = await start(page);
  await listening(page);
  await expect.poll(() => page.evaluate(() => (window.__listeners['dictation-preview'] || []).length)).toBe(1);
  await open(page, 'Voice Transcription');
  const live = v(page).getByRole('log', { name: 'What is being dictated' }), line = v(page).locator('[data-audpttmsg]');
  await expect(v(page).locator('[data-audpttlive]')).toBeHidden();

  // The card is marked so a redraw would be seen: the live words must only write their own text.
  await v(page).locator('.pg-rec').evaluate(el => { el.dataset.kept = '1'; });
  await fire(page, 'dictation-preview', { text: 'Words appear' });
  await expect(live).toHaveText('Words appear');
  await fire(page, 'dictation-preview', { text: 'Words appear <b>while</b> speaking.' });
  await expect(live).toHaveText('Words appear <b>while</b> speaking.'); // text, never markup
  await expect(live.locator('b')).toHaveCount(0);
  await expect(line).toHaveText('Live preview updating on this Mac; final text is pasted when you release the shortcut.');
  await expect(v(page).locator('.pg-rec')).toHaveAttribute('data-kept', '1');  expect(await buttonCount(page)).toBeLessThanOrEqual(3);
  // A preview is not a transcript: nothing is pasted or kept.
  expect(await calls(page, 'dictation_cleanup_and_paste')).toHaveLength(0);
  expect(await page.evaluate(() => localStorage.getItem('officekit.dictation.history.v1'))).toBeNull();

  // Leaving and coming back keeps the words that are still being said.
  await tab(page, 'History');
  await tab(page, 'Record');
  await expect(live).toHaveText('Words appear <b>while</b> speaking.');

  await paste(page, 'paste-requested-clipboard-retained');
  await fire(page, 'dictation-transcript', heard);
  await expect(v(page).locator('[data-audpttlive]')).toBeHidden();
  await expect(line).toHaveText('Paste requested. The complete transcript remains on the clipboard if the target app needs more time.');

  // A dictation that ends with nothing heard takes its words away, and the old outcome with them.
  await fire(page, 'dictation-preview', { text: 'half a' });
  await expect(live).toHaveText('half a');
  await fire(page, 'dictation-attempt-failed', { kind: 'no-speech', message: 'No speech was recognized.' });
  await expect(v(page).locator('[data-audpttlive]')).toBeHidden();
  await expect(line).toBeHidden();
  expect(problems).toEqual([]);
});

// A Mac where the shortcut was switched on before the microphone was allowed: w.__mic and w.__hk are what macOS says.
const WAITING = {
  dictation_model_status: { model_id: 'parakeet_v3', state: 'installed', message: 'Stored locally.' },
  dictation_microphone_permission: 'fn:(a,w)=>({ permission: w.__mic || "undetermined", message: "", input_available: true })',
  dictation_accessibility_permission: { permission: 'granted' },
  dictation_hotkey_status: 'fn:(a,w)=>({ key: "left_option", state: w.__hk || "disabled", custom_binding: null })',
  dictation_hotkey_enable: 'fn:(a,w)=>{ w.__hk = "ready"; return { key: "left_option", state: "ready", custom_binding: null }; }',
};
test('a shortcut that waits for the microphone turns on when the window comes back from System Settings, as Settings promised', async ({ page }) => {
  const problems = await startSettings(page, { native: WAITING, storage: { 'officekit.dictation.hotkey-enabled': 'true' } });
  await listening(page);
  await openSettings(page, 'dictation');
  const sw = pane(page).locator('[data-sk="dict.on"]');
  await expect(sw).toContainText('Needs Microphone · allow it in Permissions');
  expect(await settingsCalls(page, 'dictation_hotkey_enable')).toHaveLength(0);

  // Focus without a grant changes nothing.
  await page.evaluate(() => window.dispatchEvent(new Event('focus')));
  await page.waitForTimeout(400);
  expect(await settingsCalls(page, 'dictation_hotkey_enable')).toHaveLength(0);

  // The person allows the microphone in System Settings and comes back.
  await page.evaluate(() => { window.__mic = 'granted'; window.dispatchEvent(new Event('focus')); });
  await expect.poll(() => settingsCalls(page, 'dictation_hotkey_enable').then(c => c.length)).toBe(1);
  await expect(sw).toContainText('Hold Left Option to dictate anywhere');
  await expect(sw).toHaveAttribute('aria-checked', 'true');
  expect(await buttonCount(page)).toBeLessThanOrEqual(3);

  // Later visits ask for nothing more.
  await page.evaluate(() => window.dispatchEvent(new Event('focus')));
  await page.waitForTimeout(400);
  expect(await settingsCalls(page, 'dictation_hotkey_enable')).toHaveLength(1);
  expect(problems).toEqual([]);
});

test('Allow on the Record page turns the waiting shortcut on as soon as the microphone is allowed, and the card names the key', async ({ page }) => {
  const { problems } = await start(page, { native: { ...READY, mic: { permission: 'undetermined', input_available: true } }, storage: { 'officekit.dictation.hotkey-enabled': 'true' } });
  await listening(page);
  await page.evaluate(() => {
    window.__fn.dictation_hotkey_status = () => ({ key: 'left_option', state: window.__hk || 'disabled', custom_binding: null });
    window.__fn.dictation_hotkey_enable = () => { window.__hk = 'ready'; return { key: 'left_option', state: 'ready', custom_binding: null }; };
  });
  await open(page, 'Voice Transcription');
  await expect(v(page).locator('.pg-setup')).toContainText('Allow the microphone');
  expect(await calls(page, 'dictation_hotkey_enable')).toHaveLength(0);
  await v(page).locator('[data-audperm="microphone"]').click();
  await expect.poll(() => calls(page, 'dictation_hotkey_enable').then(c => c.length)).toBe(1);
  await expect(v(page).locator('.pg-mich')).toHaveText('Or hold Left Option in any app to dictate where you type');
  expect(await buttonCount(page)).toBeLessThanOrEqual(3);
  expect(problems).toEqual([]);
});

test('a transcript that passes its period while the window sits on Home is gone from this Mac within the hour', async ({ page }) => {
  await page.clock.install();
  const now = Date.now(), day = 86400000;
  const history = [{ id: 'fresh', text: 'Said this week.', source: 'push-to-talk', createdAt: new Date(now - 2 * day).toISOString() },
    { id: 'due', text: 'Said almost thirty days ago.', source: 'push-to-talk', createdAt: new Date(now - 30 * day + 30 * 60000).toISOString() }];
  const { problems } = await start(page, { history, storage: { 'officekit.dictation.history.retention.v1': JSON.stringify({ enabled: true, days: 30 }) } });
  await listening(page);
  const kept = () => page.evaluate(() => JSON.parse(localStorage.getItem('officekit.dictation.history.v1')).map(entry => entry.id));
  expect(await kept()).toEqual(['fresh', 'due']); // half an hour short of its thirty days
  await expect(page.locator('#v-start')).toBeVisible(); // no audio page is opened at any point

  await page.clock.fastForward('01:00:05');
  await expect.poll(kept).toEqual(['fresh']);
  // The ⌘⌥V panel keeps dictations in memory: it is given the list without the expired one.
  await expect.poll(async () => ((await calls(page, 'global_panel_set_dictations')).at(-1) || { items: [] }).items.map(item => item.id)).toEqual(['fresh']);
  expect(problems).toEqual([]);
});

test('with Settings › Dictation open, the saved-recordings line counts the recording a dictation just left', async ({ page }) => {
  const problems = await startSettings(page, { storage: { 'officekit.dictation.raw-audio': '1' }, native: {
    dictation_model_status: { model_id: 'parakeet_v3', state: 'ready', message: 'Model ready.' },
    dictation_microphone_permission: { permission: 'granted', input_available: true }, dictation_accessibility_permission: { permission: 'granted' },
    dictation_hotkey_status: { key: 'left_option', state: 'disabled', custom_binding: null },
    dictation_cleanup_and_paste: { text: 'Cleaned.', delivery_status: 'paste-requested-clipboard-retained' },
    raw_audio_status: `fn:(a,w)=>({ count: w.__rec ?? 3, bytes: (w.__rec ?? 3) * 1400000, oldestExpiresAt: ${Math.floor(Date.now() / 1000) + 3600} })`,
  } });
  await listening(page);
  await openSettings(page, 'dictation');
  await expect(pane(page)).toContainText('3 recordings · 4.2 MB · the oldest is deleted');
  const reads = (await settingsCalls(page, 'raw_audio_status')).length;

  // Push-to-talk in another app leaves one more recording; nothing is clicked in the window.
  await page.evaluate(() => { window.__rec = 4; });
  await page.evaluate(([n, p]) => Promise.all((window.__listeners[n] || []).map(fn => fn({ payload: p }))), ['dictation-transcript', heard]);
  await expect(pane(page)).toContainText('4 recordings · 5.6 MB · the oldest is deleted');
  expect((await settingsCalls(page, 'raw_audio_status')).length).toBe(reads + 1); // once per dictation
  expect(await buttonCount(page)).toBeLessThanOrEqual(3);

  // A dictation while another pane is open: the line is right when Dictation is opened again.
  await page.locator('#v-settings [data-set="general"]').click();
  await page.evaluate(() => { window.__rec = 5; });
  await page.evaluate(([n, p]) => Promise.all((window.__listeners[n] || []).map(fn => fn({ payload: p }))), ['dictation-transcript', heard]);
  await expect.poll(() => settingsCalls(page, 'raw_audio_status').then(c => c.length)).toBe(reads + 2);
  await page.locator('#v-settings [data-set="dictation"]').click();
  await expect(pane(page)).toContainText('5 recordings');
  expect(problems).toEqual([]);
});

// Whisper Tiny and Whisper Large v3 Turbo Quantized: the shell runs them, no list offers them (1.0.190 did not either).
for (const [id, name] of [['whisper_tiny', 'Whisper Tiny · Multilingual'], ['whisper_large_v3_turbo_q5', 'Whisper Large v3 Turbo Quantized · Multilingual']]) {
  test(`a Mac whose shell has ${id} selected shows it by the shell's name in Settings and in setup, and nothing breaks`, async ({ page }) => {
    const problems = await startSettings(page, { native: {
      dictation_model_status: { model_id: id, model: name, state: 'ready', message: 'Model ready.' },
      dictation_model_inventory: [{ model_id: id, model: name, state: 'ready', size_bytes: 78000000 }],
      dictation_microphone_permission: { permission: 'granted', input_available: true }, dictation_accessibility_permission: { permission: 'granted' },
      dictation_hotkey_status: { key: 'left_option', state: 'disabled', custom_binding: null },
    } });
    await listening(page);
    await openSettings(page, 'dictation');
    const select = pane(page).locator('[data-sk="dict.model"]');
    await expect(select).toHaveValue(id);
    await expect(select.locator('option:checked')).toHaveText(name);
    await expect(select.locator('option')).toHaveCount(12); // the eleven offered models and the one in use
    await expect(pane(page)).toContainText('99+ languages · Tamil included.');
    await expect(pane(page).locator('.chip-ok', { hasText: 'Downloaded' })).toHaveCount(1);
    expect(await settingsCalls(page, 'dictation_model_select')).toHaveLength(0); // showing it changes nothing
    expect(await buttonCount(page)).toBeLessThanOrEqual(3);

    // Setup's model step: the model in use is the chosen row, and the status line reads.
    await page.locator('#v-settings [data-set="general"]').click();
    await page.locator('#v-settings [data-act="setup"]').click();
    const dialog = page.locator('#setup.on');
    await dialog.locator('[data-pgs="2"]').last().click();
    await dialog.locator('[data-pgs="3"]').click();
    await expect(dialog.getByRole('radio', { checked: true })).toHaveText(name);
    await expect(dialog.getByRole('radio')).toHaveCount(12);
    await expect(dialog.locator('.pg-mstat')).toHaveText('Model ready. Speech to text works offline.');
    expect(await buttonCount(page)).toBeLessThanOrEqual(3);
    expect(problems).toEqual([]);
  });
}
