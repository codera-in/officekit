import { expect, test } from '@playwright/test';
import { READY, SAMPLE, bar, calls, fire, open, record, session, start, stopRec, v } from './audio-shell.mjs';
import { buttonCount } from './catalogue-real.mjs';

// Voice Transcription, Meeting Notes and Speech Coach on a stubbed shell (plan 2026-12-20-redesign-phase-d6-audio-remaining,
// D6-2). Recording, permissions, the speech model and file transcription are native commands that need macOS permissions,
// so they are stubbed here; the notes route is stubbed too (a real-backend check is in the last test). Nothing from the
// prototype's sample shows, a recording raises the Quit question, and a locked Mac sends no dictation or coach command.
test('Voice Transcription opens on this Mac\'s speech setup and an empty History, never the sample', async ({ page }) => {
  const { problems } = await start(page);
  await open(page, 'Voice Transcription');
  await expect(v(page).locator('.pg-ready')).toContainText('Ready · Parakeet v3 · Auto-detect · Microphone');
  await expect(v(page)).not.toContainText(SAMPLE);
  await v(page).getByRole('tab', { name: 'History' }).click();
  await expect(v(page)).toContainText('Recordings, files and dictation from other apps appear here.');
  await expect(v(page)).toContainText('0 transcripts · stored on this Mac');
  expect(await buttonCount(page)).toBeLessThanOrEqual(3);
  expect(problems).toEqual([]);
});

test('missing setup shows the steps; Download and Allow call the native commands', async ({ page }) => {
  await start(page, { native: { ...READY, model: { state: 'missing', model: 'Parakeet v3', message: 'Download the model to start.' }, mic: { permission: 'not_determined' } } });
  await open(page, 'Voice Transcription');
  await expect(v(page).locator('.pg-stt')).toHaveText('2 steps before you can record');
  await expect(v(page).locator('.recbtn')).toHaveCount(0);
  await v(page).locator('[data-aud="model"]').click();
  await expect.poll(() => calls(page, 'dictation_prepare_model').then(c => c.length)).toBe(1);
  await expect(v(page).locator('.pg-stt')).toHaveText('1 step before you can record');
  await v(page).locator('[data-audperm="microphone"]').click();
  await expect.poll(() => calls(page, 'dictation_request_microphone_permission').then(c => c.length)).toBe(1);
  await expect(v(page).locator('.pg-setup')).toHaveCount(0);
  await expect(v(page).locator('.recbtn')).toBeEnabled();
});

test('TinyASR without a language: the step says to choose one and its link opens Settings › Dictation', async ({ page }) => {
  const { problems } = await start(page, { native: { ...READY, model: { model_id: 'tinyasr', state: 'not_installed', model: 'TinyASR · 73 languages', message: 'Choose a spoken language in Settings › Dictation. TinyASR downloads only that language\'s pack.' } } });
  await open(page, 'Voice Transcription');
  await expect(v(page).locator('.pg-setup')).toContainText('Choose a spoken language in Settings › Dictation.');
  await expect(v(page).locator('[data-aud="model"]')).toHaveCount(0);
  expect(await buttonCount(page)).toBeLessThanOrEqual(3);
  await v(page).locator('.pg-setup').getByText('Open Settings', { exact: true }).click();
  await expect(page.locator('#v-settings [data-sk="dict.lang"]')).toBeVisible();
  expect(await calls(page, 'dictation_prepare_model')).toEqual([]);
  expect(problems).toEqual([]);
});

test('a recording streams its words, saves to History on stop, and asks before Quit while it runs', async ({ page }) => {
  const { problems } = await start(page);
  await open(page, 'Voice Transcription');
  await record(page);
  expect(await calls(page, 'dictation_meeting_record_start')).toEqual([{ source: 'microphone', owner: 'voice' }]);
  await expect(v(page).locator('[data-audlive]')).toContainText('Words appear here a few seconds after they are said.');
  await fire(page, 'dictation-meeting-chunk', { text: 'hello there', translated_text: '' });
  await fire(page, 'dictation-meeting-progress', { duration_seconds: 65 });
  await expect(v(page).locator('[data-audlive]')).toHaveText('hello there');
  await expect(v(page).locator('[data-audtimer]')).toHaveText('01:05');
  // Phase N's Quit question still guards a running recording.
  await fire(page, 'quick-access', { action: 'quit' });
  await expect(page.locator('#sheet.on')).toContainText('Quitting stops the active recording or file operations.');
  await page.locator('#sheet.on').getByRole('button', { name: 'Cancel' }).click();
  expect(await calls(page, 'officekit_quit')).toEqual([]);
  await stopRec(page);
  expect(await calls(page, 'dictation_meeting_record_stop')).toHaveLength(1);
  await fire(page, 'dictation-meeting-chunk', { text: 'general kenobi' });
  await fire(page, 'dictation-meeting-stopped', { duration_seconds: 66 });
  await expect(v(page).locator('[data-audedit]')).toHaveValue('hello there general kenobi');
  await expect(v(page).locator('[data-audmeta]')).toContainText('Saved to History');
  const stored = await page.evaluate(() => JSON.parse(localStorage.getItem('officekit.dictation.history.v1')));
  expect(stored.entries?.[0] ?? stored[0]).toMatchObject({ text: 'hello there general kenobi', source: 'meeting', tool: 'voice' });
  expect((await calls(page, 'global_panel_set_dictations')).at(-1).items[0].text).toBe('hello there general kenobi');
  expect(await buttonCount(page)).toBeLessThanOrEqual(3);
  // Stopped: Quit no longer asks.
  await fire(page, 'quick-access', { action: 'quit' });
  await expect.poll(() => calls(page, 'officekit_quit').then(c => c.length)).toBe(1);
  expect(problems).toEqual([]);
});

// The shell's stop command sleeps 350 ms before it returns, and a short recording's "stopped" event can come first:
// the transcript is kept and no error is shown (1.0.190 only cleared a flag there).
test('a recording whose stopped event arrives before the stop command returns keeps its transcript and shows no error', async ({ page }) => {
  const { problems } = await start(page);
  await open(page, 'Voice Transcription');
  await record(page);
  await fire(page, 'dictation-meeting-chunk', { text: 'quick note' });
  await page.evaluate(() => {
    const invoke = window.__TAURI__.core.invoke;
    window.__TAURI__.core.invoke = async (cmd, args) => {
      if (cmd !== 'dictation_meeting_record_stop') return invoke(cmd, args);
      window.__calls.push({ command: cmd, args: null });
      await Promise.all((window.__listeners['dictation-meeting-stopped'] || []).map(fn => fn({ payload: { duration_seconds: 3 } })));
      return { is_recording: false };
    };
  });
  await stopRec(page);
  await expect(v(page).locator('[data-audedit]')).toHaveValue('quick note');
  await v(page).locator('[data-aud="again"]').click();
  await expect(v(page).locator('.recbtn')).toBeVisible();
  await expect(v(page).locator('.pg-err')).toHaveCount(0);
  expect(problems).toEqual([]);
});

test('a file is transcribed on this Mac; a cancel and a missing model say so plainly', async ({ page }) => {
  await start(page, { file: 'cancelled' });
  await open(page, 'Voice Transcription');
  await v(page).getByRole('tab', { name: 'Transcribe a file' }).click();
  await expect(v(page).locator('.drop')).not.toHaveAttribute('data-drop', /.*/);
  await v(page).locator('[data-aud="file"]').click();
  await expect(v(page).locator('.pg-fmsg')).toHaveText('No file was chosen.');
  await page.evaluate(() => { window.__file = 'The speech model is not prepared'; });
  await v(page).locator('[data-aud="file"]').click();
  await expect(v(page).locator('.pg-fmsg')).toHaveText('Download the speech model in Settings › Dictation, then try again.');
  await page.evaluate(() => { window.__file = { text: '  ' }; });
  await v(page).locator('[data-aud="file"]').click();
  await expect(v(page).locator('.pg-fmsg')).toHaveText('No speech was recognized in this audio file.');
  await page.evaluate(() => { window.__file = { text: 'bonjour à tous', translated_text: 'hello everyone' }; });
  await v(page).locator('[data-aud="file"]').click();
  await expect(v(page).locator('.pg-msg')).toHaveText('Audio transcribed on this Mac, with an English translation.');
  await v(page).getByRole('tab', { name: 'English translation' }).click();
  await expect(v(page).locator('[data-audedit]')).toHaveValue('hello everyone');
  await v(page).getByRole('tab', { name: 'Transcript' }).click();
  await v(page).locator('[data-audedit]').fill('bonjour');
  await expect(v(page).locator('.pg-msg')).toHaveText('Source transcript changed. Translate it again to refresh the English result.');
  await expect(v(page).locator('[data-audwords]')).toHaveText('1 word');
});

test('History lists 1.0.190 entries with their source and removes one', async ({ page }) => {
  const now = new Date().toISOString();
  await start(page, { history: [{ id: 'h1', text: 'from a file', source: 'audio-file', createdAt: now }, { id: 'h2', text: 'typed by voice', source: 'push-to-talk', createdAt: now }] });
  await open(page, 'Voice Transcription');
  await v(page).getByRole('tab', { name: 'History' }).click();
  await expect(v(page).locator('.pg-hrow')).toHaveCount(2);
  await expect(v(page).locator('.pg-hrow').first()).toContainText('Audio file');
  await expect(v(page).locator('.pg-hrow').nth(1)).toContainText('Push-to-talk');
  await v(page).locator('[data-audrm="h1"]').click();
  await expect(v(page).locator('.pg-hrow')).toHaveCount(1);
  await expect(v(page)).toContainText('Transcript removed from history.');
  await v(page).locator('[data-audopen="h2"]').first().click();
  await expect(v(page).locator('[data-audedit]')).toHaveValue('typed by voice');
});

for (const name of ['Voice Transcription', 'Meeting Notes']) test(`${name}: Stop takes the exact place of Start, and the bar has no button while recording`, async ({ page }) => {
  await start(page);
  await open(page, name);
  await expect(v(page).locator('.pg-ready')).toContainText('Ready');
  await expect(bar(page).locator('button:visible')).toHaveCount(0);
  const settled = () => page.waitForFunction(() => document.getAnimations().every(a => a.playState !== 'running' || a.effect.getTiming().iterations === Infinity));
  await settled();
  const before = await v(page).locator('.recbtn').boundingBox();
  await v(page).locator('.recbtn').focus();
  await page.keyboard.press('Meta+Enter');
  await expect(v(page).getByRole('button', { name: 'Stop recording' })).toBeFocused();
  await settled();
  const after = await v(page).locator('.recbtn').boundingBox();
  expect(Math.abs(after.x - before.x)).toBeLessThanOrEqual(1);
  expect(Math.abs(after.y - before.y)).toBeLessThanOrEqual(1);
  await expect(bar(page).locator('button:visible')).toHaveCount(0);
  // The second half of a double-click on Start lands on Stop: it must not end the recording.
  await v(page).locator('.recbtn').evaluate(b => b.dispatchEvent(new MouseEvent('click', { bubbles: true, detail: 2 })));
  expect(await calls(page, 'dictation_meeting_record_stop')).toEqual([]);
  await page.keyboard.press('Meta+Enter');
  await expect.poll(() => calls(page, 'dictation_meeting_record_stop').then(c => c.length)).toBe(1);
});

test('Copy changes only its label and the message: the result does not animate in again or lose its place', async ({ page }) => {
  await start(page);
  await page.evaluate(() => Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText: async () => {} } }));
  await open(page, 'Voice Transcription');
  await record(page);
  await fire(page, 'dictation-meeting-chunk', { text: 'a long line of words. '.repeat(400) });
  await stopRec(page);
  await fire(page, 'dictation-meeting-stopped', { duration_seconds: 66 });
  const text = v(page).locator('[data-audedit]');
  await expect(text).toBeVisible();
  await page.waitForTimeout(450); // its own entrance is over
  await page.evaluate(() => { window.__rise = 0; document.addEventListener('animationstart', e => { if (e.animationName === 'rise') window.__rise++; }, true); });
  await text.evaluate(e => { e.scrollTop = 120; });
  await bar(page).getByRole('button', { name: 'Copy' }).click();
  await expect(bar(page).getByRole('button', { name: 'Copied ✓' })).toBeVisible();
  await expect(bar(page).getByRole('button', { name: 'Copy', exact: true })).toBeVisible(); // and back again
  expect(await page.evaluate(() => window.__rise)).toBe(0);
  expect(await text.evaluate(e => e.scrollTop)).toBe(120);
});

const COACHED = '33333333-3333-4333-8333-333333333333';
test('a meeting recording makes notes, saves them to Saved meetings, and a coached meeting gets a Coaching tab', async ({ page }) => {
  const { formats, problems } = await start(page, { notes: [session({ id: COACHED, meeting: true, corrections: [{ said: 'more better', better: 'better', why: 'Comparative' }] })] });
  await open(page, 'Meeting Notes');
  await expect(v(page).locator('[data-audsrc="dual"]')).toHaveAttribute('aria-checked', 'true');
  await record(page);
  expect(await calls(page, 'dictation_meeting_record_start')).toEqual([{ source: 'dual', owner: 'meeting' }]);
  await fire(page, 'dictation-meeting-chunk', { text: 'we decided to ship on friday' });
  await stopRec(page);
  await fire(page, 'speech-coach-meeting-saved', { sessionId: COACHED });
  await fire(page, 'dictation-meeting-stopped', { duration_seconds: 30 });
  await expect(v(page).locator('.nt[data-s="Decisions"]')).toContainText('we');
  expect(formats).toEqual(['we decided to ship on friday']);
  await expect(v(page).locator('.pg-msg')).toHaveText('Meeting notes are ready. Review or edit them before sharing.');
  const saved = await page.evaluate(() => JSON.parse(localStorage.getItem('officekit.records.v1')).savedResults);
  expect(saved).toHaveLength(1);
  expect(saved[0]).toMatchObject({ kind: 'meeting-notes', toolId: 'dictate_stt', inputs: { coachSessionId: COACHED } });
  expect(JSON.stringify(saved[0])).not.toContain('ship on friday</'); // only the Markdown, never the raw transcript field
  expect(saved[0].result).toEqual({ markdown: expect.stringContaining('# Meeting notes') });
  await v(page).getByRole('tab', { name: 'Coaching' }).click();
  await expect(v(page).locator('.co-fix')).toContainText('more better');
  await v(page).getByRole('tab', { name: 'Transcript' }).click();
  await v(page).locator('[data-audtr]').fill('we decided to ship on monday');
  await expect(v(page).locator('.pg-msg')).toHaveText('The transcript changed. Make the notes again from the Notes tab.');
  expect(await buttonCount(page)).toBeLessThanOrEqual(3);
  await v(page).getByRole('tab', { name: 'Saved meetings' }).click();
  await expect(v(page).locator('.pg-mlist li')).toHaveCount(1);
  await v(page).locator('[data-audmopen]').click();
  await expect(v(page).locator('.nt[data-s="Decisions"]')).toContainText('we');
  await expect(v(page).getByRole('tab', { name: 'Transcript' })).toHaveCount(0);
  expect(problems).toEqual([]);
});

test('a notes failure is said inline and the card is told; an empty recording says nothing was heard', async ({ page }) => {
  await start(page);
  await open(page, 'Meeting Notes');
  await record(page);
  await stopRec(page);
  await fire(page, 'dictation-meeting-stopped', { duration_seconds: 3 });
  await expect(v(page).locator('.au-rt .err')).toContainText('Recording stopped. No speech has been recognized yet.');
  await record(page);
  await fire(page, 'dictation-meeting-chunk', { text: 'FAIL please' });
  await stopRec(page);
  await fire(page, 'dictation-meeting-stopped', { duration_seconds: 3 });
  await expect(v(page).locator('.pg-msg')).toContainText('Error processing notes');
  // 1.0.190 also opened "This operation didn't finish" for a notes failure (showAppleCrashReport).
  await expect(page.locator('#sheet.on h2')).toHaveText('This operation didn’t finish');
  await expect(page.locator('#sheet.on .ok-errsum')).toContainText('Error processing notes');
  await page.locator('#sheet.on [data-act="close"]').click();
  await expect(v(page)).toContainText('Make the notes again');
});

test('Speech Coach shows this Mac\'s sessions, records pattern feedback and starts a practice session', async ({ page }) => {
  const notes = [1, 2, 3, 4].map(i => session({ id: `s${i}`, startedAt: `2026-12-1${i}T10:00:00Z` }));
  const { problems } = await start(page, { notes });
  await open(page, 'Speech Coach');
  await expect(v(page).locator('.pg-ready')).toContainText('Live cues are on in every app');
  await expect(v(page).locator('.co-nums')).toContainText('140');
  await expect(v(page)).not.toContainText(SAMPLE);
  await v(page).locator('[data-audpat="filler_words"][data-k="useful"]').check();
  await expect.poll(() => calls(page, 'speech_coach_set_pattern_useful')).toEqual([{ patternId: 'filler_words', useful: true }]);
  await v(page).getByRole('button', { name: 'Start a practice session' }).click();
  expect(await calls(page, 'quick_controls_set_tool')).toEqual([{ tool: 'listenIn', enabled: true }]);
  await expect(v(page).getByRole('button', { name: 'Stop practice session' })).toBeVisible();
  await v(page).getByRole('tab', { name: 'Sessions' }).click();
  await expect(v(page).locator('.co-row[data-coshow]')).toHaveCount(4);
  expect(await buttonCount(page)).toBeLessThanOrEqual(3);
  expect(problems).toEqual([]);
});

test('a locked Mac reads nothing native and asks to activate before recording', async ({ page }) => {
  await start(page, { lic: 'locked', history: [{ id: 'h1', text: 'kept locally', source: 'audio-file', createdAt: new Date().toISOString() }] });
  for (const name of ['Voice Transcription', 'Meeting Notes', 'Speech Coach']) await open(page, name);
  await open(page, 'Voice Transcription');
  await record(page);
  await expect(page.locator('#v-activate')).toBeVisible();
  const sent = await page.evaluate(() => window.__calls.map(c => c.command).filter(c => /^(dictation_|speech_coach_|quick_controls_|global_panel_)/.test(c)));
  expect(sent).toEqual([]);
});

test('real backend: the local notes formatter turns a recorded transcript into saved Markdown', async ({ page }) => {
  const { problems } = await start(page, { realNotes: true });
  await open(page, 'Meeting Notes');
  await record(page);
  await fire(page, 'dictation-meeting-chunk', { text: 'We decided to launch on Friday. Sam will update the release notes by Thursday.' });
  await stopRec(page);
  await fire(page, 'dictation-meeting-stopped', { duration_seconds: 12 });
  await expect(v(page).locator('.pg-msg')).toHaveText('Meeting notes are ready. Review or edit them before sharing.', { timeout: 20_000 });
  await expect(v(page).locator('.nt[data-s="Decisions"]')).toContainText('Friday');
  const saved = await page.evaluate(() => JSON.parse(localStorage.getItem('officekit.records.v1')).savedResults);
  expect(saved[0].result.markdown).toContain('Friday');
  expect(problems).toEqual([]);
});

test('away from the page, the meeting card follows the notes and its Copy and Open come back to this window', async ({ page }) => {
  await start(page);
  await open(page, 'Meeting Notes');
  await record(page);
  await fire(page, 'dictation-meeting-chunk', { text: 'we agreed on the budget' });
  await page.getByRole('button', { name: 'Home' }).click();
  await fire(page, 'dictation-meeting-stopping', {});
  await fire(page, 'dictation-meeting-stopped', { duration_seconds: 90 });
  await expect.poll(() => calls(page, 'meeting_result_show').then(c => c.map(x => x.card.step))).toEqual(['finishing', 'notes', 'saved']);
  const { id } = (await calls(page, 'meeting_result_show')).at(-1).card;
  await fire(page, 'meeting-result-action', { id, action: 'copy' });
  await expect.poll(() => calls(page, 'result_copy_text').then(c => c.length)).toBe(1);
  expect((await calls(page, 'result_copy_text'))[0].text).toContain('# Meeting notes');
  await fire(page, 'meeting-result-action', { id, action: 'open-notes' });
  await expect(page.locator('#crumbs b')).toHaveText('Meeting notes');
  await expect(v(page).locator('.nt[data-s="Decisions"]')).toContainText('we');
  // A press for a card this window did not make does nothing.
  await fire(page, 'meeting-result-action', { id: 'other', action: 'copy' });
  expect(await calls(page, 'result_copy_text')).toHaveLength(1);
});
