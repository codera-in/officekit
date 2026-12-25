import { expect, test } from '@playwright/test';
import { calls, fire, open, start, v } from './audio-shell.mjs';
import { buttonCount } from './catalogue-real.mjs';
import { goTool } from './go-tool.mjs';
import { openSettings, pane, startSettings, status } from './settings-stub.mjs';

// What the parked 1.0.190 dictation specs asserted and no live spec did (docs/parity/test-migration/
// browser-media-audio-dictation.md): Settings › Dictation on the stubbed settings shell, and "How it was made" in
// Voice Transcription › History on the stubbed audio shell. Push-to-talk is native, so its events are fired by hand.
const sk = (page, key) => pane(page).locator(`[data-sk="${key}"]`);
const on = (page, key) => expect(sk(page, `dict.smart.${key}`));
const stored = (page, key) => page.evaluate(k => localStorage.getItem(k), key);
const emit = (page, name, payload) => page.evaluate(([n, p]) => Promise.all((window.__listeners[n] || []).map(fn => fn({ payload: p }))), [name, payload]);
const listening = page => expect.poll(() => page.evaluate(() => (window.__listeners['dictation-transcript'] || []).length)).toBeGreaterThan(0);
const NATIVE = {
  dictation_model_status: { model_id: 'parakeet_v3', state: 'ready', message: 'Model ready.' },
  dictation_microphone_permission: { permission: 'granted', input_available: true }, dictation_accessibility_permission: { permission: 'granted' },
  dictation_hotkey_status: { key: 'left_option', state: 'disabled', custom_binding: null },
  dictation_cleanup_and_paste: { text: 'Cleaned.', delivery_status: 'paste-requested-clipboard-retained' },
  speech_coach_status: { settings: { enabled: true, paused: false, context: 'casual', focus: 'grammar', targetPaceMin: 110, targetPaceMax: 160, placement: 'top_center', overlayVisible: true } },
  raw_audio_status: `fn:(a,w)=>({ count: w.__rec ?? 3, bytes: 4300000, oldestExpiresAt: ${Math.floor(Date.now() / 1000) + 3600} })`,
  raw_audio_clear: 'fn:(a,w)=>{ const n = w.__rec ?? 3; w.__rec = 0; return n; }',
};

test('keeping raw audio is off until switched on; the line counts what is kept, the two links call the shell, and a refusal puts the switch back', async ({ page }) => {
  await startSettings(page, { native: NATIVE });
  await openSettings(page, 'dictation');
  await on(page, 'rawAudio').toHaveAttribute('aria-checked', 'false');
  await expect(pane(page)).toContainText('Never sent anywhere or included in reports. Deleted after 24 hours.');
  await sk(page, 'dict.smart.rawAudio').click();
  await on(page, 'rawAudio').toHaveAttribute('aria-checked', 'true');
  await expect(pane(page)).toContainText('3 recordings · 4.3 MB · the oldest is deleted');
  expect((await calls(page, 'dictation_set_raw_audio')).at(-1)).toEqual({ enabled: true });
  expect(await stored(page, 'officekit.dictation.raw-audio')).toBe('1');
  await sk(page, 'dict.raw.show').click();
  await expect.poll(() => calls(page, 'raw_audio_show').then(c => c.length)).toBe(1);
  await sk(page, 'dict.raw.clear').click();
  await expect(pane(page)).toContainText('Cleared 3 recordings');
  expect(await buttonCount(page)).toBeLessThanOrEqual(3); // the two actions are links
  await sk(page, 'dict.smart.rawAudio').click();
  await on(page, 'rawAudio').toHaveAttribute('aria-checked', 'false');
  expect((await calls(page, 'dictation_set_raw_audio')).at(-1)).toEqual({ enabled: false });
  await expect(pane(page)).toContainText('No recordings saved yet.');

  await page.evaluate(() => { window.__fail.dictation_set_raw_audio = 'refused'; });
  await sk(page, 'dict.smart.rawAudio').click();
  await expect(status(page)).toHaveText('That setting could not be changed, so it stays as it was. Dictation keeps working.');
  await on(page, 'rawAudio').toHaveAttribute('aria-checked', 'false');
  expect(await stored(page, 'officekit.dictation.raw-audio')).not.toBe('1');
});

test('smart dictation starts on its defaults, every switch reaches the shell and the next dictation, and the choices are kept after a restart', async ({ page }) => {
  await startSettings(page, { native: NATIVE });
  await listening(page);
  await openSettings(page, 'dictation');
  for (const [key, value] of [['smartCleanup', 'true'], ['appContext', 'true'], ['fieldText', 'false'], ['fasterResults', 'true'], ['fixGrammar', 'false'], ['readySound', 'false']]) await on(page, key).toHaveAttribute('aria-checked', value);
  await on(page, 'keepMicReadySeconds').toHaveValue('2');
  await expect(sk(page, 'dict.smart.keepMicReadySeconds').locator('option')).toHaveText(['Close at once', '1 second', '2 seconds', '5 seconds', '30 seconds']);
  for (const words of ['Password fields are always skipped.', 'Names, jargon and your dictionary are left alone.', 'A short, quiet tick the moment the microphone is ready.', 'Nothing is recorded while it waits.']) await expect(pane(page)).toContainText(words);

  const dictate = () => emit(page, 'dictation-transcript', { text: 'um we was late', audio_duration_seconds: 2, capture_generation: 1 });
  await dictate();
  await sk(page, 'dict.smart.fixGrammar').click();
  await on(page, 'fixGrammar').toHaveAttribute('aria-checked', 'true');
  await sk(page, 'dict.smart.smartCleanup').focus();
  await page.keyboard.press('Space');
  await on(page, 'smartCleanup').toHaveAttribute('aria-checked', 'false');
  await dictate();
  expect((await calls(page, 'dictation_cleanup_and_paste')).map(a => [a.fixGrammar, a.mode])).toEqual([[false, 'smart'], [true, 'rules']]);

  await sk(page, 'dict.smart.fieldText').click();
  await on(page, 'fieldText').toHaveAttribute('aria-checked', 'true');
  await sk(page, 'dict.smart.appContext').click();
  await on(page, 'appContext').toHaveAttribute('aria-checked', 'false');
  expect((await calls(page, 'dictation_set_context_options')).slice(-2)).toEqual([{ appContext: true, fieldText: true }, { appContext: false, fieldText: true }]);
  await sk(page, 'dict.smart.fasterResults').click();
  await on(page, 'fasterResults').toHaveAttribute('aria-checked', 'false');
  await sk(page, 'dict.smart.fasterResults').click();
  await on(page, 'fasterResults').toHaveAttribute('aria-checked', 'true');
  expect((await calls(page, 'dictation_set_streaming_commit')).slice(-2)).toEqual([{ enabled: false }, { enabled: true }]);
  await sk(page, 'dict.smart.readySound').click();
  await on(page, 'readySound').toHaveAttribute('aria-checked', 'true');
  await sk(page, 'dict.smart.keepMicReadySeconds').selectOption('0');
  await sk(page, 'dict.smart.keepMicReadySeconds').selectOption('30');
  await expect.poll(async () => (await calls(page, 'dictation_set_mic_ready')).slice(-3)).toEqual([{ readySound: true, keepSeconds: 2 }, { readySound: true, keepSeconds: 0 }, { readySound: true, keepSeconds: 30 }]);
  expect(await buttonCount(page)).toBeLessThanOrEqual(3);

  await page.reload();
  await expect(page.locator('#v-start')).toBeVisible();
  await openSettings(page, 'dictation');
  for (const [key, value] of [['smartCleanup', 'false'], ['appContext', 'false'], ['fieldText', 'true'], ['fasterResults', 'true'], ['fixGrammar', 'true'], ['readySound', 'true']]) await on(page, key).toHaveAttribute('aria-checked', value);
  await on(page, 'keepMicReadySeconds').toHaveValue('30');
});

test('plain words are added without a "misheard as", several at once by commas, and shown as Word next to a replacement', async ({ page }) => {
  await startSettings(page, { native: NATIVE });
  await openSettings(page, 'dictation');
  const row = text => pane(page).locator('.srow.pitem', { has: page.locator('b', { hasText: new RegExp(`^${text}$`) }) });
  await sk(page, 'dict.addw').fill('Kubernetes, easydp');
  await sk(page, 'dict.add').click();
  await expect(status(page)).toHaveText('2 words saved on this Mac.');
  await expect(row('Kubernetes')).toContainText('Word');
  await expect(row('Kubernetes')).not.toContainText('misheard');
  await expect(row('easydp')).toHaveCount(1);
  expect((await calls(page, 'dictation_set_vocabulary')).at(-1).terms.sort()).toEqual(['Kubernetes', 'easydp']);
  await sk(page, 'dict.addw').fill('EasyDP');
  await sk(page, 'dict.adds').fill('ecdp');
  await sk(page, 'dict.add').click();
  await expect(row('EasyDP')).toContainText('Often misheard as “ecdp”');
  await expect(pane(page)).toContainText('3 of 256 terms');
  await sk(page, 'dict.addw').fill('KUBERNETES');
  await sk(page, 'dict.adds').fill('');
  await sk(page, 'dict.add').click();
  await expect(status(page)).toContainText(/already/i);
  await expect(pane(page)).toContainText('3 of 256 terms');
});

test('a suggestion kept from an earlier edit is added to the dictionary or dismissed, and a dismissed one stays away after a restart', async ({ page }) => {
  await startSettings(page, { native: NATIVE, storage: { 'officekit.dictation.suggestions.v1': JSON.stringify([{ source: 'sedu', replacement: 'Sedhu' }, { source: 'office kit', replacement: 'OfficeKit' }]) } });
  await openSettings(page, 'dictation');
  const p = pane(page);
  await expect(p).toContainText('Suggested from your edits · 2 suggestions');
  const sugg = text => p.locator('.srow.pitem', { hasText: text });
  await sugg('sedu → Sedhu').locator('[data-v="add"]').click();
  await expect(status(page)).toHaveText('Term saved on this Mac.');
  await expect(p).toContainText('Often misheard as “sedu”');
  await expect(p).toContainText('Suggested from your edits · 1 suggestion');
  await sugg('office kit → OfficeKit').locator('[data-v="no"]').click();
  await expect(p).not.toContainText('Suggested from your edits');
  await page.reload();
  await expect(page.locator('#v-start')).toBeVisible();
  await openSettings(page, 'dictation');
  await expect(pane(page)).toContainText('1 of 256 terms');
  await expect(pane(page)).not.toContainText('Suggested from your edits');
  expect(await stored(page, 'officekit.dictation.suggestions.dismissed.v1')).toContain('office kit');
});

test('Speech Coach in Settings offers five things to work on and seven pace zones, and a chosen zone is saved', async ({ page }) => {
  await startSettings(page, { native: NATIVE });
  await openSettings(page, 'dictation');
  await expect(sk(page, 'coach.focus').locator('option')).toHaveCount(5);
  await expect(sk(page, 'coach.focus')).toHaveValue('grammar');
  await expect(sk(page, 'coach.pace').locator('option')).toHaveCount(7);
  await sk(page, 'coach.pace').selectOption('120-170');
  await expect.poll(async () => (await calls(page, 'speech_coach_configure')).at(-1)?.settings).toMatchObject({ targetPaceMin: 120, targetPaceMax: 170, focus: 'grammar' });
});

test('old transcripts leave History after the chosen number of days; the period is changed in Settings and kept', async ({ page }) => {
  const now = Date.now();
  await startSettings(page, { native: NATIVE, storage: {
    'officekit.dictation.history.v1': JSON.stringify([{ id: 'expired', text: 'Transcript older than the retention period.', source: 'meeting', createdAt: new Date(now - 31 * 86400000).toISOString() },
      { id: 'recent', text: 'Recent transcript stays available.', source: 'push-to-talk', createdAt: new Date(now - 10 * 86400000).toISOString() }]),
    'officekit.dictation.history.retention.v1': JSON.stringify({ enabled: true, days: 30 }) } });
  const history = async () => { await goTool(page, 'voice_transcription'); await page.locator('#v-tool [data-ttab="History"]').click(); };
  await history();
  const rows = page.locator('#v-tool .pg-hrow');
  await expect(rows).toHaveCount(1);
  await expect(rows.first()).toContainText('Recent transcript stays available.');
  await expect(rows.first()).toContainText(/Auto-clears in \d+ days/);
  await expect(page.locator('#v-tool .pg-foot')).toContainText('Kept 30 days');
  await page.locator('#v-tool .pg-foot a', { hasText: 'Change in Settings' }).click();
  await expect(page.locator('#v-settings h1')).toHaveText('Dictation');
  await expect(sk(page, 'dict.hist.on')).toHaveAttribute('aria-checked', 'true');
  await expect(sk(page, 'dict.hist.days')).toHaveValue('30');
  await sk(page, 'dict.hist.days').selectOption('7');
  await expect(status(page)).toHaveText('Automatic cleanup is on. Transcripts older than 7 days are removed from this Mac.');
  await history();
  await expect(rows).toHaveCount(0);
  await expect(page.locator('#v-tool .pg-foot')).toContainText('Kept 7 days');
  expect(await stored(page, 'officekit.dictation.history.v1')).not.toContain('Recent transcript');
  await page.reload();
  await expect(page.locator('#v-start')).toBeVisible();
  await openSettings(page, 'dictation');
  await expect(sk(page, 'dict.hist.on')).toHaveAttribute('aria-checked', 'true');
  await expect(sk(page, 'dict.hist.days')).toHaveValue('7');
});

/* ── "How it was made": Voice Transcription › History ── */
const STEPS = { text: 'So I think easydp is ready.', delivery_status: 'paste-requested-clipboard-retained',
  steps: { after_smart: 'so I think easy D P is ready', dictionary_changes: [{ from: 'easy D P', to: 'easydp' }], rules_text: 'So I think easydp is ready.', polished: false } };
const cleanup = (page, result) => page.evaluate(r => { window.__fn.dictation_cleanup_and_paste = () => r; }, result);
const heard = (page, over = {}) => fire(page, 'dictation-transcript', { text: 'so um I think easy D P is ready', audio_duration_seconds: 4, capture_generation: 3,
  capture: { recorded_seconds: 4.2, speech_seconds: 3.1, had_speech: true, level_db: -31 }, ...over });
const historyTab = async page => { await open(page, 'Voice Transcription'); await v(page).getByRole('tab', { name: 'History' }).click(); };
const detail = page => v(page).locator('.pg-detail');
const section = (page, title) => detail(page).locator('.pg-sec', { has: page.locator('.pg-sech b', { hasText: new RegExp(`^${title}$`) }) });
const firstRow = page => v(page).locator('.pg-hrow').first();
const openSteps = async page => { await firstRow(page).getByRole('button', { name: /^Show how the transcript/ }).or(firstRow(page).locator('a[data-audsteps]')).first().click(); await expect(detail(page)).toBeVisible(); };

test('a push-to-talk transcript opens its steps, from what the microphone heard to what was pasted, and they go with the transcript', async ({ page }) => {
  await start(page);
  await cleanup(page, STEPS);
  await heard(page, { raw_audio_expires_at: Math.floor(Date.now() / 1000) + 3600 });
  await historyTab(page);
  await expect(firstRow(page)).toContainText('So I think easydp is ready.');
  await expect(firstRow(page).locator('.pg-hmeta')).toContainText('Push-to-talk');
  await openSteps(page);
  await expect(v(page).locator('.pg-hlist')).toHaveCount(0);
  await expect(section(page, 'Microphone')).toContainText('Recorded 4.2 s · speech found 3.1 s');
  await expect(section(page, 'Microphone')).toContainText('loudest level -31 dB');
  await expect(section(page, 'Speech model \\(raw\\)')).toContainText('so um I think easy D P is ready');
  // Each step marks what it changed against the step above.
  await expect(section(page, 'Smart cleanup').locator('del')).toHaveText(['um']);
  await expect(section(page, 'Smart cleanup')).toContainText('removed 1 word');
  await expect(section(page, 'Smart cleanup').locator('.pg-badge').first()).toHaveText('1 removed');
  await expect(section(page, 'Dictionary and tidy').locator('ins')).toHaveText(['So', 'easydp', 'ready.']);
  await expect(section(page, 'Dictionary and tidy').locator('del')).toHaveText(['so', 'easy', 'D', 'P', 'ready']);
  await expect(section(page, 'Dictionary and tidy').locator('.pg-badge').first()).toHaveText('3 changed');
  await expect(section(page, 'Dictionary and tidy')).toContainText('Dictionary: “easy D P” → easydp');
  await expect(section(page, 'Fix grammar')).toContainText('Not used.');
  await expect(section(page, 'Final text')).toContainText('Pasted');
  await expect(section(page, 'Final text')).toContainText('Same as the step above.');
  await expect(detail(page)).toContainText('Smart cleanup on');
  // The kept raw audio says when it goes, and opens in Finder.
  await expect(section(page, 'Microphone')).toContainText('Raw audio kept until');
  await detail(page).locator('[data-aud="rawaudio"]').click();
  await expect.poll(() => calls(page, 'raw_audio_show').then(c => c.length)).toBe(1);
  // Copy raw and Copy final are links, so the view adds no button.
  expect(await buttonCount(page)).toBe(0);
  await detail(page).locator('[data-audcopyfinal]').click();
  await expect.poll(async () => (await calls(page, 'result_copy_text')).at(-1)).toEqual({ text: 'So I think easydp is ready.' });
  await detail(page).locator('[data-audcopyraw]').click();
  await expect.poll(async () => (await calls(page, 'result_copy_text')).at(-1)).toEqual({ text: 'so um I think easy D P is ready' });
  await page.keyboard.press('Escape');
  await expect(detail(page)).toHaveCount(0);
  await expect(v(page).locator('.pg-hlist')).toBeVisible();

  // One saved without raw audio, or whose copy has expired, has no such line.
  await heard(page);
  await openSteps(page);
  await expect(section(page, 'Microphone')).toContainText('Recorded 4.2 s');
  await expect(detail(page)).not.toContainText('Raw audio kept until');
  await detail(page).locator('[data-aud="back"]').click();
  await heard(page, { raw_audio_expires_at: Math.floor(Date.now() / 1000) - 60 });
  await openSteps(page);
  await expect(detail(page)).not.toContainText('Raw audio kept until');

  // The steps are kept with the transcript over a restart, and removed with it.
  await page.reload();
  await expect(page.locator('#v-start')).toBeVisible();
  await historyTab(page);
  await expect(v(page).locator('.pg-hrow')).toHaveCount(3);
  await openSteps(page);
  await expect(detail(page)).toContainText('Dictionary: “easy D P” → easydp');
  await detail(page).locator('[data-aud="back"]').click();
  for (let left = 2; left >= 0; left--) { await firstRow(page).locator('[data-audrm]').click(); await expect(v(page).locator('.pg-hrow')).toHaveCount(left); }
  expect(await page.evaluate(() => localStorage.getItem('officekit.dictation.history.v1'))).not.toContain('easy D P');
});

test('a Fix grammar step shows what was changed and why, and says "Not used" when it was off', async ({ page }) => {
  await start(page);
  await cleanup(page, { text: 'We bought fruit and an apple was cheap.', delivery_status: 'paste-requested-clipboard-retained', steps: { after_smart: 'we buyed fruit and a apple was cheap', dictionary_changes: [],
    rules_text: 'We buyed fruit and a apple was cheap.', grammar_text: 'We bought fruit and an apple was cheap.',
    grammar_fixes: [{ from: 'buyed', to: 'bought', hint: 'Irregular past tense' }, { from: 'a', to: 'an', hint: 'Use an before a vowel sound' }], polished: false } });
  await heard(page, { text: 'we buyed fruit and a apple was cheap', capture_generation: 8 });
  await historyTab(page);
  await openSteps(page);
  const grammar = section(page, 'Fix grammar');
  await expect(grammar.locator('.pg-badge').first()).toHaveText('2 changed');
  await expect(grammar).toContainText('“buyed” → “bought” (Irregular past tense)');
  await expect(grammar.locator('ins')).toHaveText(['bought', 'an']);
  await expect(grammar.locator('del')).toHaveText(['buyed', 'a']);
  await detail(page).locator('[data-aud="back"]').click();
  await cleanup(page, { text: 'Hello there.', delivery_status: 'paste-requested-clipboard-retained', steps: { after_smart: 'hello there', dictionary_changes: [], rules_text: 'Hello there.', polished: false } });
  await heard(page, { text: 'hello there', capture_generation: 9 });
  await openSteps(page);
  await expect(section(page, 'Fix grammar')).toContainText('Not used.');
  await expect(section(page, 'Fix grammar').locator('ins, del')).toHaveCount(0);
});

test('History says where an attempt broke: nothing heard, words lost, or a cleanup that failed; older entries say they have no steps', async ({ page }) => {
  const now = new Date().toISOString();
  await start(page, { history: [{ id: 'm', text: 'Meeting words.', source: 'meeting', createdAt: now }, { id: 'p', text: 'Older push to talk.', source: 'push-to-talk', createdAt: now }] });
  await historyTab(page);
  const row = id => v(page).locator('.pg-hrow', { has: page.locator(`[data-audrm="${id}"]`) });
  await expect(row('m').locator('.pg-hmeta')).toContainText('Meeting recording');
  await expect(row('m')).not.toContainText('No steps recorded');
  await expect(row('m').locator('[data-audsteps]')).toHaveCount(0);
  await expect(row('p')).toContainText('No steps recorded');
  await expect(row('p').locator('[data-audsteps]')).toHaveCount(0);

  // Nothing was heard: a row with no text to open or copy, and steps that say what was skipped.
  await fire(page, 'dictation-attempt-failed', { kind: 'no-speech', message: 'No speech heard. Recorded 3.0 s, loudest level -62 dB.', capture: { recorded_seconds: 3, speech_seconds: 0, had_speech: false, level_db: -62 }, model: 'small.en' });
  await expect(v(page).locator('.pg-hrow')).toHaveCount(3);
  await expect(firstRow(page)).toContainText(/No speech/);
  await expect(firstRow(page).locator('[data-audrm]')).toBeVisible();
  await expect(firstRow(page).locator('[data-audopen], [data-audhcopy], [data-audhdl]')).toHaveCount(0);
  await firstRow(page).locator('a[data-audsteps]').click();
  await expect(detail(page)).toContainText('no speech detected');
  await expect(detail(page)).toContainText('too quiet');
  await expect(detail(page)).toContainText('Skipped, there was no speech.');
  await expect(detail(page)).toContainText('Nothing was pasted.');
  await expect(detail(page).locator('[data-audcopyfinal]')).toHaveCount(0);
  expect(await buttonCount(page)).toBe(0);
  await detail(page).locator('[data-aud="back"]').click();

  // A step that drops most of the words is flagged on the row and in the steps.
  await cleanup(page, { text: 'one two three', delivery_status: 'paste-requested-clipboard-retained', steps: { after_smart: 'one two three', dictionary_changes: [], rules_text: 'One two three.', polished: false } });
  await heard(page, { text: 'one two three four five six seven eight nine ten', model: 'small.en', pieces: ['one two three four five', 'six seven eight nine ten'], capture_generation: 4 });
  await expect(firstRow(page).locator('.pg-flag')).toHaveText('Words lost');
  await firstRow(page).locator('a[data-audsteps]').click();
  await expect(detail(page)).toContainText('small.en');
  await expect(detail(page)).toContainText('decoded in 2 pieces');
  await expect(section(page, 'Smart cleanup')).toContainText('10 → 3');
  await expect(section(page, 'Smart cleanup')).toContainText('removed 70% of the words');
  await detail(page).locator('[data-aud="back"]').click();

  // A failed cleanup keeps what was heard and says nothing was pasted.
  await page.evaluate(() => { delete window.__fn.dictation_cleanup_and_paste; window.__fail.dictation_cleanup_and_paste = 'cleanup service unavailable'; });
  await heard(page, { text: 'please send the report today', capture_generation: 5 });
  await expect(firstRow(page)).toContainText('please send the report today');
  await expect(firstRow(page).locator('.pg-flag')).toHaveText('Cleanup failed');
  await firstRow(page).locator('a[data-audsteps]').click();
  await expect(detail(page)).toContainText('Raw text kept here; nothing was pasted.');
  await expect(detail(page).locator('[data-audcopyfinal]')).toHaveCount(0);
  await detail(page).locator('[data-aud="back"]').click();

  // Clear all asks first.
  await expect(v(page).locator('.pg-hrow')).toHaveCount(5);
  await v(page).locator('[data-aud="clearall"]').click();
  await expect(page.locator('#sheet.on')).toContainText('Clear all transcripts?');
  await page.locator('#sheet.on [data-act="close"]').click();
  await expect(v(page).locator('.pg-hrow')).toHaveCount(5);
  await v(page).locator('[data-aud="clearall"]').click();
  await page.locator('#sheet.on [data-pgdo]').click();
  await expect(v(page).locator('.pg-hrow')).toHaveCount(0);
  await expect(v(page)).toContainText('Transcript history cleared from this Mac.');
});
