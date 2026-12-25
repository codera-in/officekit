import { expect, test } from '@playwright/test';
import { READY, bar, calls, fire, open, record, session, start, stopRec, v } from './audio-shell.mjs';
import { buttonCount } from './catalogue-real.mjs';

// What the parked 1.0.190 browser specs asserted about Voice Transcription, Meeting Notes and Speech Coach and no live
// spec did (docs/parity/test-migration/browser-media-audio-dictation.md). Recording, permissions and the speech model are
// native, so the shell is stubbed (ui-tests/audio-shell.mjs); the notes route is stubbed unless a test says "real service".
const REC = '7d9f2c1e-52ab-4c3d-9e8f-0123456789ab';
const TALK = '[00:04] You: Morning all.\n[00:12] Others: We decided to ship on Friday.';
const LEFT = { id: REC, startedAt: Math.floor(Date.now() / 1000) - 60, seconds: 1440, owner: 'meeting' };
const stopped = (over = {}) => ({ duration_seconds: 60, text: TALK, recording_id: REC, failed_seconds: 0, can_retry: true, owner: 'meeting', ...over });
const READY_MSG = 'Meeting notes are ready. Review or edit them before sharing.';
const tabs = page => v(page).locator('.ttabs:not(.pg-rtabs) [role="tab"]');
const resultTabs = page => v(page).locator('.pg-rtabs [role="tab"]');
const barButtons = page => bar(page).locator('button:visible');
const gone = page => calls(page, 'dictation_meeting_delete_recording');
const drafts = page => page.evaluate(() => JSON.parse(localStorage.getItem('officekit.meeting.own-notes.v1') || '[]'));
const savedNotes = page => page.evaluate(() => JSON.parse(localStorage.getItem('officekit.records.v1') || '{"savedResults":[]}').savedResults);
const savedFile = async (page, at = -1) => { const c = (await calls(page, 'result_save')).at(at); return { name: c.suggestedName, text: Buffer.from(c.base64Data, 'base64').toString('utf8') }; };
const answer = (page, cmd, value) => page.evaluate(([c, x]) => { window.__fn[c] = () => x; }, [cmd, value]);
const noClipboard = page => page.evaluate(() => Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText: async () => {} } }));

test('each audio tool has its own tabs, a line that says what is ready, links to the other two, and one Start control', async ({ page }) => {
  await start(page, { notes: [session()] });
  await open(page, 'Voice Transcription');
  await expect(tabs(page)).toHaveText(['Record', 'Transcribe a file', 'History']);
  await expect(v(page).locator('.pg-ready')).toContainText('Ready · Parakeet v3 · Auto-detect · Microphone');
  await expect(v(page).locator('.related a')).toHaveText([/^Meeting notes$/i, /^Speech coach$/i]);
  await expect(v(page).locator('.recbtn')).toHaveCount(1);
  await expect(v(page).locator('[data-audsrc]')).toHaveCount(0);
  expect(await buttonCount(page)).toBeLessThanOrEqual(3);
  await expect(barButtons(page)).toHaveCount(0);

  await v(page).locator('.related a', { hasText: /meeting notes/i }).click();
  await expect(page.locator('#crumbs b')).toHaveText(/^Meeting notes$/i);
  await expect(tabs(page)).toHaveText(['Record', 'Import a recording', 'Saved meetings']);
  await expect(tabs(page).first()).toHaveAttribute('aria-selected', 'true');
  await expect(v(page).locator('[data-audsrc="dual"]')).toHaveAttribute('aria-checked', 'true');
  await expect(v(page).locator('.pg-ready')).toContainText('Microphone + Mac audio');
  await expect(v(page).locator('.related a')).toHaveText([/^Speech to text$/i, /^Speech coach$/i]);
  await expect(v(page).locator('.recbtn')).toHaveCount(1);
  await expect(v(page).getByRole('button', { name: /Generate meeting notes/ })).toHaveCount(0);
  expect(await buttonCount(page)).toBeLessThanOrEqual(3);
  // Import has the file drop, and no source to choose.
  await tabs(page).nth(1).click();
  await expect(tabs(page).nth(1)).toHaveAttribute('aria-selected', 'true');
  await expect(v(page).locator('.drop [data-audmn="file"]')).toHaveText('Choose file…');

  await v(page).locator('.related a', { hasText: /speech coach/i }).click();
  await expect(page.locator('#crumbs b')).toHaveText(/^Speech coach$/i);
  await expect(tabs(page)).toHaveText(['Overview', 'Sessions']);
  await expect(v(page).locator('.pg-ready')).toContainText('Live cues are on in every app');
  await expect(v(page).getByRole('button', { name: 'Start a practice session' })).toBeVisible();
  expect(await buttonCount(page)).toBe(1);
  await tabs(page).nth(1).click();
  expect(await buttonCount(page)).toBe(0);
  await expect(v(page).locator('[data-audc="clear"]')).toHaveText('Clear coach history');

  // The ready line leads to Settings › Dictation.
  await open(page, 'Voice Transcription');
  await v(page).locator('.pg-ready a').click();
  await expect(page.locator('#v-settings h1')).toHaveText('Dictation');
  await expect(page.locator('#v-settings [data-sk="dict.key"]')).toBeVisible();
});

test('a voice recording is saved to History by itself; Copy and Download hold it, and Delete asks first', async ({ page }) => {
  await start(page);
  await noClipboard(page);
  await open(page, 'Voice Transcription');
  await record(page);
  await fire(page, 'dictation-meeting-chunk', { text: 'Remind me to call the bank tomorrow' });
  await stopRec(page);
  await fire(page, 'dictation-meeting-stopped', { duration_seconds: 12 });
  await expect(v(page).locator('[data-audedit]')).toHaveValue('Remind me to call the bank tomorrow');
  const meta = v(page).locator('[data-audmeta]');
  await expect(meta).toContainText('12 s · 7 words · Saved to History');
  await expect(meta.locator('a')).toHaveText(['Start a new recording', 'Delete']);
  await expect(resultTabs(page)).toHaveCount(0);
  await expect(barButtons(page)).toHaveText(['Copy', /^Download \.txt/]);
  expect(await buttonCount(page)).toBe(2);
  await bar(page).getByRole('button', { name: 'Copy' }).click();
  await expect(bar(page).getByRole('button', { name: 'Copied ✓' })).toBeVisible();
  expect(await calls(page, 'result_copy_text')).toEqual([{ text: 'Remind me to call the bank tomorrow' }]);
  await expect(bar(page).getByRole('button', { name: 'Copy', exact: true })).toBeVisible();
  await bar(page).getByRole('button', { name: /Download \.txt/ }).click();
  await expect.poll(() => calls(page, 'result_save').then(c => c.length)).toBe(1);
  const file = await savedFile(page);
  expect(file.name).toMatch(/^transcript-\d{4}-\d{2}-\d{2}\.txt$/);
  expect(file.text).toBe('Remind me to call the bank tomorrow');

  await meta.locator('[data-aud="again"]').click();
  await expect(v(page).locator('.recbtn')).toBeVisible();
  await tabs(page).nth(2).click();
  const row = v(page).locator('.pg-hrow');
  await expect(row).toHaveCount(1);
  await expect(row.locator('.pg-hmeta')).toContainText('Recording');
  await expect(row.locator('.au-ic')).toHaveAttribute('data-kind', 'RECORDING');
  expect(await buttonCount(page)).toBe(0);
  await row.locator('a[data-audopen]').click();
  await expect(v(page).locator('[data-audedit]')).toHaveValue('Remind me to call the bank tomorrow');
  // Delete asks; Cancel keeps the transcript, Delete removes it from History too and goes back there.
  await v(page).locator('[data-aud="del"]').click();
  await expect(page.locator('#sheet.on')).toContainText('Delete this transcript from this Mac?');
  await page.locator('#sheet.on [data-act="close"]').click();
  await expect(v(page).locator('[data-audedit]')).toBeVisible();
  await v(page).locator('[data-aud="del"]').click();
  await page.locator('#sheet.on [data-pgdo]').click();
  await expect(page.locator('#toast')).toContainText('Transcript deleted from this Mac.');
  await expect(tabs(page).nth(2)).toHaveAttribute('aria-selected', 'true');
  await expect(v(page).locator('.pg-hrow')).toHaveCount(0);
  expect(await page.evaluate(() => localStorage.getItem('officekit.dictation.history.v1'))).not.toContain('call the bank');
});

test('Meeting Notes names the notes after the calendar meeting, saves only the Markdown, and Copy and Download follow the open tab', async ({ page }) => {
  const { formats } = await start(page);
  await page.evaluate(() => { window.__fn.ergonomics_get_state = () => ({ calendar: { status: 'ok', selectedEvent: { id: 'e1', title: 'Weekly planning', start: Math.floor(Date.now() / 1000) + 300 } } }); });
  await open(page, 'Meeting Notes');
  await expect(v(page).locator('.au-rt')).toContainText('Weekly planning');
  await expect(v(page).locator('.au-rt')).toContainText('The notes get its name.');
  await record(page);
  expect(await calls(page, 'dictation_meeting_record_start')).toEqual([{ source: 'dual', owner: 'meeting' }]);
  await fire(page, 'dictation-meeting-chunk', { text: 'We decided to ship on Thursday. Priya sends the invoice by Friday.' });
  await stopRec(page);
  await fire(page, 'dictation-meeting-stopped', { duration_seconds: 30 });
  await expect(v(page).locator('.pg-msg')).toHaveText(READY_MSG);
  await expect(v(page).locator('.nt-h')).toHaveText('Weekly planning');
  await expect(resultTabs(page)).toHaveText(['Notes', 'Transcript']);
  await expect(v(page).locator('[data-ausaved]')).toHaveText('Saved to Saved meetings');
  await expect(barButtons(page)).toHaveText(['Copy notes', /^Download \.md/]);
  expect(await buttonCount(page)).toBe(2);
  const saved = await savedNotes(page);
  expect(saved).toHaveLength(1);
  expect(saved[0]).toMatchObject({ kind: 'meeting-notes', title: 'Weekly planning', inputs: {} });
  expect(Object.keys(saved[0].result)).toEqual(['markdown']);
  expect(Object.keys(saved[0])).not.toContain('transcript');
  await bar(page).getByRole('button', { name: /Download \.md/ }).click();
  await expect.poll(() => calls(page, 'result_save').then(c => c.length)).toBe(1);
  let file = await savedFile(page);
  expect(file.name).toMatch(/^officekit-meeting-notes-\d{4}-\d{2}-\d{2}\.md$/);
  expect(file.text).toBe(saved[0].result.markdown);

  await resultTabs(page).nth(1).click();
  await expect(barButtons(page)).toHaveText(['Copy', /^Download \.txt/]);
  await bar(page).getByRole('button', { name: /Download \.txt/ }).click();
  await expect.poll(() => calls(page, 'result_save').then(c => c.length)).toBe(2);
  file = await savedFile(page);
  expect(file.name).toMatch(/^transcript-\d{4}-\d{2}-\d{2}\.txt$/);
  expect(file.text).toBe('We decided to ship on Thursday. Priya sends the invoice by Friday.');
  // A changed transcript asks for new notes with a link, and the link makes them.
  await v(page).locator('[data-audtr]').fill('We decided to ship on Monday.');
  await resultTabs(page).first().click();
  await v(page).locator('[data-audmn="remake"]').click();
  await expect.poll(() => formats).toEqual(['We decided to ship on Thursday. Priya sends the invoice by Friday.', 'We decided to ship on Monday.']);
  await expect(v(page).locator('.au-stale')).toHaveCount(0);
  expect(await savedNotes(page)).toHaveLength(1);
  // The result's message leaves with the result; the notes are in Saved meetings.
  await v(page).locator('[data-audmn="again"]').click();
  await expect(v(page).locator('.pg-msg')).toHaveCount(0);
  await expect(v(page).locator('.recbtn')).toBeVisible();
  await tabs(page).nth(2).click();
  await expect(v(page).locator('.pg-mlist li')).toHaveCount(1);
  await expect(v(page).locator('.pg-mlist li')).toContainText('Weekly planning');
  await v(page).locator('[data-audmopen]').click();
  await expect(v(page).locator('.nt-h')).toHaveText('Weekly planning');
  await expect(v(page).locator('.nt[data-s="Decisions"]')).toContainText('We decided');
});

test('Meeting Notes opens on Record with the two sources side by side, and asks for Mac audio only when it is recorded', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  await start(page, { native: { ...READY, screen: { permission: 'denied' } } });
  await open(page, 'Meeting Notes');
  await expect(tabs(page).first()).toHaveAttribute('aria-selected', 'true');
  await expect(v(page).locator('.pg-setup')).toBeVisible();
  await expect(v(page).locator('.pg-setup [data-audperm="screen"]')).toBeVisible();
  await expect(v(page).locator('.recbtn')).toHaveCount(0);
  expect(await buttonCount(page)).toBeLessThanOrEqual(3);
  const shape = await v(page).locator('[data-audsrc]').evaluateAll(cards => { const [both, mic] = cards.map(c => c.getBoundingClientRect()); return { two: cards.length === 2, sideBySide: Math.abs(both.top - mic.top) < 2 && mic.left >= both.right }; });
  expect(shape).toEqual({ two: true, sideBySide: true });
  await v(page).locator('[data-audsrc="microphone"]').click();
  await expect(v(page).locator('[data-audsrc="microphone"]')).toHaveAttribute('aria-checked', 'true');
  await expect(v(page).locator('.pg-setup')).toHaveCount(0);
  await expect(v(page).locator('.pg-ready')).toContainText('Microphone only');
  await record(page);
  expect(await calls(page, 'dictation_meeting_record_start')).toEqual([{ source: 'microphone', owner: 'meeting' }]);
});

test('the recorder’s transcript replaces the live words; a part with no saved sound offers no second try and the sound goes', async ({ page }) => {
  await start(page);
  await open(page, 'Meeting Notes');
  await record(page);
  await fire(page, 'dictation-meeting-chunk', { text: 'second part' });
  await fire(page, 'dictation-meeting-stopped', stopped({ text: 'first part second part', failed_seconds: 10, can_retry: false }));
  await expect(v(page).locator('.pg-msg')).toHaveText(READY_MSG);
  await expect(v(page).locator('.pg-meta').first()).toContainText('10 s not transcribed');
  await expect(v(page).locator('.pg-meta').first()).not.toContainText('try again');
  await resultTabs(page).nth(1).click();
  await expect(v(page).locator('[data-audtr]')).toHaveValue('first part second part');
  await expect.poll(() => gone(page)).toEqual([{ id: REC }]);
});

test('real service: own notes are kept when nothing was heard, and another recording’s own notes are never used', async ({ page }) => {
  const OTHER = '8d9f2c1e-52ab-4c3d-9e8f-0123456789ab';
  await start(page, { realNotes: true, interrupted: [LEFT], storage: { 'officekit.meeting.own-notes.v1': JSON.stringify([{ at: (LEFT.startedAt + 2) * 1000, text: 'Of the other meeting', recording: OTHER }, { at: Date.now() - 8 * 86_400_000, text: 'Expired' }]) } });
  await open(page, 'Meeting Notes');
  await expect(v(page).locator('.au-left')).toBeVisible();
  await answer(page, 'dictation_meeting_finish_interrupted', stopped());
  await v(page).locator('[data-auleft="finish"]').click();
  await expect(v(page).locator('.pg-msg')).toHaveText(READY_MSG, { timeout: 20_000 });
  await expect(v(page).locator('[data-notes]')).toContainText('ship on Friday');
  await expect(v(page).locator('[data-notes]')).not.toContainText('Of the other meeting');
  // The other meeting's draft is still there for its own recording; the expired one is deleted, not only hidden.
  expect(await drafts(page)).toEqual([{ at: (LEFT.startedAt + 2) * 1000, text: 'Of the other meeting', recording: OTHER }]);
  await page.evaluate(() => { window.__interrupted = []; });
  await v(page).locator('[data-audmn="again"]').click();

  await record(page);
  await v(page).locator('[data-audown]').fill('Nobody joined');
  await fire(page, 'dictation-meeting-stopped', stopped({ duration_seconds: 9, text: '', recording_id: null }));
  await expect(v(page).locator('.pg-msg')).toHaveText(READY_MSG, { timeout: 20_000 });
  await expect(v(page).locator('.nt[data-s="Your Notes"]')).toContainText('Nobody joined');
  expect((await savedNotes(page)).map(x => x.result.markdown).filter(md => /## Your Notes\n\nNobody joined/.test(md))).toHaveLength(1);
});

test('the sound goes at once when History leads back to the own notes, and waits for the saved notes when it cannot', async ({ page }) => {
  await start(page);
  let release; const held = new Promise(ok => { release = ok; });
  await page.route('**/api/dictate/format-notes', async route => { await held; await route.fallback(); });
  await open(page, 'Meeting Notes');
  // History leads back: the draft is tied to the recording while it runs, then to the History entry, and the sound goes.
  await record(page);
  await v(page).locator('[data-audown]').fill('Ask about pricing');
  await fire(page, 'dictation-meeting-progress', { duration_seconds: 5, recording_id: REC });
  await expect.poll(async () => (await drafts(page))[0]).toMatchObject({ text: 'Ask about pricing', recording: REC });
  await fire(page, 'dictation-meeting-stopped', stopped());
  await expect(v(page).locator('.au-work')).toContainText('Making the notes');
  await expect.poll(() => gone(page)).toEqual([{ id: REC }]);
  expect((await drafts(page))[0].history).toBeTruthy();
  release();
  await expect(v(page).locator('.pg-msg')).toHaveText(READY_MSG);
  await expect(v(page).locator('[data-ausaved]')).toHaveText('Saved to Saved meetings');
  expect(await drafts(page)).toEqual([]);
});

test('the sound stays until the notes are saved when the own notes could not be tied to History', async ({ page }) => {
  const { posts } = await start(page);
  let release; const held = new Promise(ok => { release = ok; });
  await page.route('**/api/dictate/format-notes', async route => { await held; await route.fallback(); });
  await open(page, 'Meeting Notes');
  await record(page);
  await v(page).locator('[data-audown]').fill('Ask about pricing');
  await fire(page, 'dictation-meeting-progress', { duration_seconds: 5, recording_id: REC });
  await page.evaluate(() => { const save = Storage.prototype.setItem;
    Storage.prototype.setItem = function (key, value) { if (key === 'officekit.meeting.own-notes.v1' && value.includes('"history"')) throw new DOMException('Full', 'QuotaExceededError'); return save.call(this, key, value); }; });
  await fire(page, 'dictation-meeting-stopped', stopped());
  await expect(v(page).locator('.au-work')).toContainText('Making the notes');
  expect(await gone(page), 'nothing else leads back to the notes yet').toEqual([]);
  release();
  await expect(v(page).locator('.pg-msg')).toHaveText(READY_MSG);
  expect(posts.at(-1)).toEqual({ transcript: TALK, own_notes: 'Ask about pricing' });
  await expect.poll(() => gone(page)).toEqual([{ id: REC }]);
});

test('an interrupted meeting that cannot be finished says why and stays; finished, it is saved and leaves Record', async ({ page }) => {
  await start(page, { interrupted: [LEFT] });
  await open(page, 'Meeting Notes');
  const card = v(page).locator('.au-left');
  await expect(card).toContainText('24 minutes are safe on this Mac.');
  expect(await buttonCount(page)).toBe(1); // Make the notes; Start is the round control, Delete a link
  await page.evaluate(() => { window.__fail.dictation_meeting_finish_interrupted = 'The speech model could not be loaded. The recording is still saved'; });
  await card.getByRole('button', { name: 'Make the notes' }).click();
  await expect(v(page).locator('.au-rt .err')).toContainText('still saved');
  await expect(card).toBeVisible();
  expect(await gone(page)).toEqual([]);

  await page.evaluate(() => { delete window.__fail.dictation_meeting_finish_interrupted; });
  await answer(page, 'dictation_meeting_finish_interrupted', stopped());
  await card.getByRole('button', { name: 'Make the notes' }).click();
  await expect(v(page).locator('.pg-msg')).toHaveText(READY_MSG);
  await expect(v(page).locator('.nt[data-s="Decisions"]')).toContainText('Morning');
  await expect(v(page).locator('[data-ausaved]')).toHaveText('Saved to Saved meetings');
  await expect.poll(() => gone(page)).toEqual([{ id: REC }]);
  await page.evaluate(() => { window.__interrupted = []; });
  await v(page).locator('[data-audmn="again"]').click();
  await expect(v(page).locator('.recbtn')).toBeVisible();
  await expect(card).toHaveCount(0);
  expect(await buttonCount(page)).toBe(0);
});

test('Transcribe a file keeps Choose file… in the drop zone and shows the result', async ({ page }) => {
  await start(page, { file: { text: 'We decided to ship on Thursday.' } });
  await open(page, 'Voice Transcription');
  await tabs(page).nth(1).click();
  await expect(v(page).locator('.drop [data-aud="file"]')).toHaveText('Choose file…');
  await expect(v(page).locator('.drop')).toContainText('WAV, MP3 or M4A');
  expect(await buttonCount(page)).toBe(0);
  await expect(barButtons(page)).toHaveCount(0);
  await v(page).locator('[data-aud="file"]').click();
  await expect(v(page).locator('[data-audedit]')).toHaveValue('We decided to ship on Thursday.');
  await expect(v(page).locator('[data-aud="again"]')).toHaveText('Transcribe another file');
  const history = await page.evaluate(() => JSON.parse(localStorage.getItem('officekit.dictation.history.v1')));
  expect(history[0]).toMatchObject({ text: 'We decided to ship on Thursday.', source: 'audio-file' });
  await v(page).locator('[data-aud="again"]').click();
  await expect(tabs(page).nth(1)).toHaveAttribute('aria-selected', 'true');
  await expect(v(page).locator('.drop')).toBeVisible();
});

test('Speech Coach says where the pace and the filler words stand, lists every session, and Clear coach history asks first', async ({ page }) => {
  const notes = Array.from({ length: 6 }, (_, i) => session({ id: `s${i}`, startedAt: `2026-12-0${i + 1}T09:00:00Z`, fillerWords: 8 - i, paceWpm: 130 + i, speechSeconds: 60, durationSeconds: 90, pitchMedianHz: 120 }));
  await start(page, { notes });
  await open(page, 'Speech Coach');
  await expect(v(page).locator('.co-nums')).toContainText('135');
  await expect(v(page).locator('.co-nums [data-ok="1"]')).toHaveText('In your range');
  await expect(v(page).locator('.co-nums')).toContainText(/\d\.\d fewer than the 5 before/);
  await expect(v(page).locator('.co-line .pt')).toHaveCount(6);
  await tabs(page).nth(1).click();
  await expect(v(page).locator('.co-row[data-coshow]')).toHaveCount(6);
  // Cancel sends nothing; Clear removes the sessions on this Mac.
  await v(page).locator('[data-audc="clear"]').click();
  await expect(page.locator('#sheet.on')).toContainText('Clear coach history?');
  await page.locator('#sheet.on [data-act="close"]').click();
  expect(await calls(page, 'speech_coach_clear_notes')).toEqual([]);
  await expect(v(page).locator('.co-row[data-coshow]')).toHaveCount(6);
  await v(page).locator('[data-audc="clear"]').click();
  await page.locator('#sheet.on [data-pgdo]').click();
  await expect.poll(() => calls(page, 'speech_coach_clear_notes').then(c => c.length)).toBe(1);
  await expect(v(page)).toContainText('No sessions yet.');
});

test('Speech Coach with one session: its pitch, the habit heard twice, the first-session line, and why grammar tips are missing', async ({ page }) => {
  const one = session({ id: 'coach-session-1', focus: 'grammar', recognizedWords: 40, fillerWords: 2, paceWpm: 120, pitchMedianHz: 123, speechSeconds: 20, durationSeconds: 20,
    languagePatterns: ['grammar.subject_verb', 'grammar.subject_verb'], dismissedPatterns: [], usefulPatterns: [] });
  await start(page, { notes: [one] });
  await page.evaluate(() => {
    window.__fn.speech_coach_status = () => ({ state: 'enabled', languageModelAvailable: false, settings: { enabled: true, paused: false, context: 'casual', focus: 'grammar', targetPaceMin: 110, targetPaceMax: 160 } });
    window.__fn.speech_coach_rules = () => [{ id: 'grammar.subject_verb', title: 'Subject–verb agreement', rule: 'A plural subject takes a plural verb.', wrong: 'The prices is low.', right: 'The prices are low.' }];
    window.__fn.speech_coach_set_pattern_dismissed = a => { window.__notes = window.__notes.map(n => ({ ...n, dismissedPatterns: a.dismissed ? [a.patternId] : [] })); return null; };
  });
  await open(page, 'Speech Coach');
  await expect(v(page).locator('.co-nums')).toContainText('120');
  await expect(v(page).locator('.pg-foot')).toHaveText('Your usual voice pitch in conversations is 123 Hz.');
  await expect(v(page).locator('.co-wait')).toContainText('One session so far.');
  await expect(v(page).locator('.co-note')).toContainText('Grammar and vocabulary tips need Apple Intelligence');
  const habit = v(page).locator('.co-hab li', { hasText: 'Match the verb to its subject' });
  await expect(habit).toContainText('Heard twice in your last conversation.');
  await expect(habit.locator('.co-eg')).toHaveText('For example: The prices is low. The prices are low.');
  // Hidden: the tip says so and its example goes.
  await habit.locator('[data-k="dismissed"]').check();
  await expect.poll(() => calls(page, 'speech_coach_set_pattern_dismissed')).toEqual([{ patternId: 'grammar.subject_verb', dismissed: true }]);
  await expect(habit).toContainText('Hidden. It is left out of your results.');
  await expect(habit.locator('.co-eg')).toHaveCount(0);
});

test('real service: decisions still open stay out of Decisions; the notes are changed, downloaded as changed, kept after a restart, and Delete asks first', async ({ page }) => {
  await start(page, { realNotes: true });
  await open(page, 'Meeting Notes');
  await record(page);
  await fire(page, 'dictation-meeting-stopped', stopped({ recording_id: null, text: 'We need a decision on pricing by Friday. The team must make a decision before launch. Decision is required by Friday. The team reached a decision to retain the current price.' }));
  await expect(v(page).locator('.pg-msg')).toHaveText(READY_MSG, { timeout: 20_000 });
  const decisions = v(page).locator('.nt[data-s="Decisions"] [data-nt]');
  await expect(decisions).toHaveText(['The team reached a decision to retain the current price']);
  const made = (await savedNotes(page))[0].result.markdown;
  expect(made).toContain('- We need a decision on pricing by Friday');
  expect(made).toContain('- [ ] The team must make a decision before launch');
  expect(made.split('## Decisions\n')[1].split('\n\n')[0]).toBe('- The team reached a decision to retain the current price');

  // A changed line replaces the saved copy; markup typed into it stays text.
  await decisions.first().fill('Keep the price <script>must remain plain text</script>');
  await expect.poll(async () => (await savedNotes(page))[0].result.markdown).toContain('- Keep the price ');
  expect((await savedNotes(page))[0].result.markdown.split('## Decisions\n')[1].split('\n\n')[0]).toBe('- Keep the price &lt;script&gt;must remain plain text&lt;/script&gt;');
  expect(await savedNotes(page)).toHaveLength(1);
  await expect(v(page).locator('[data-ausaved]')).toHaveText('Saved to Saved meetings');
  await bar(page).getByRole('button', { name: /Download \.md/ }).click();
  await expect.poll(() => calls(page, 'result_save').then(c => c.length)).toBe(1);
  expect((await savedFile(page)).text).toBe((await savedNotes(page))[0].result.markdown);

  await page.reload();
  await expect(page.locator('#v-start')).toBeVisible();
  await open(page, 'Meeting Notes');
  await tabs(page).nth(2).click();
  await expect(v(page).locator('.pg-mlist li')).toHaveCount(1);
  await v(page).locator('[data-audmopen]').click();
  await expect(v(page).locator('.nt[data-s="Decisions"] [data-nt]')).toHaveText(['Keep the price <script>must remain plain text</script>']);
  await expect(v(page).locator('.nt script')).toHaveCount(0);
  // Delete is a link that asks; then the notes are gone from this Mac.
  await v(page).locator('[data-audmn="del"]').click();
  await expect(page.locator('#sheet.on')).toContainText('Delete these meeting notes from this Mac?');
  await page.locator('#sheet.on [data-pgdo]').click();
  await expect(page.locator('#toast')).toContainText('Meeting notes deleted from this Mac.');
  await expect(v(page).locator('.pg-mlist li')).toHaveCount(0);
  expect(await savedNotes(page)).toEqual([]);
});

test('real service: searching for what Speech Coach measures finds it, and it opens from Audio & Dictation', async ({ page }) => {
  await start(page);
  // From here the catalogue and the search come from the local service, not the stub.
  await page.route('**/api/tools/search**', route => { const url = new URL(route.request().url());
    return route.continue({ url: `http://127.0.0.1:${process.env.OFFICEKIT_UI_TEST_API_PORT || '19873'}${url.pathname}${url.search}`, headers: { ...route.request().headers(), authorization: `Bearer ${process.env.OFFICEKIT_UI_TEST_TOKEN}` } }); });
  await page.reload();
  await expect(page.locator('#v-start')).toBeVisible();
  for (const words of ['speech coach', 'filler words', 'speaking pace']) {
    await page.keyboard.press('Meta+k');
    await expect(page.locator('#pal')).toHaveClass(/on/);
    await page.locator('#pin').fill(words);
    await expect(page.locator('#presults .res b', { hasText: /^Speech coach$/i }).first(), words).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(page.locator('#pal')).not.toHaveClass(/on/);
  }
  await page.locator('.tbar [data-nav="tools"]').click();
  await page.locator('#nav [data-cat]', { hasText: 'Audio' }).click();
  await page.locator('#v-tools .tl[data-tool="speech_coach"]').click();
  await expect(page.locator('#crumbs')).toContainText(/Audio/);
  await expect(tabs(page)).toHaveText(['Overview', 'Sessions']);
  await expect(v(page).getByRole('button', { name: 'Start a practice session' })).toBeVisible();
});
