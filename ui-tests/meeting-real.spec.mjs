import { expect, test } from '@playwright/test';
import { calls, fire, open, record, session, start, stopRec, v } from './audio-shell.mjs';
import { buttonCount } from './catalogue-real.mjs';

// The meeting-recording upgrade (docs/hld/meeting-recording.md) and Speech Coach in the redesigned app, on the stubbed shell.
const TALK = '[00:04] You: Morning all.\n[00:12] Others: We decided to ship on Friday.\n[00:31] Others: Support has read it.';
const HEALTH = { recording_id: 'rec-1', duration_seconds: 65, microphone_level: 0.8, system_level: 0.4, microphone: 'ok', system: 'ok', recoverable: true };
const LEFT = { id: '11111111-1111-4111-8111-111111111111', startedAt: Math.floor(Date.now() / 1000) - 60, seconds: 1900, owner: 'meeting' };
const stopped = (over = {}) => ({ duration_seconds: 1980, text: TALK, recording_id: 'rec-1', failed_seconds: 0, can_retry: true, owner: 'meeting', ...over });
const drafts = page => page.evaluate(() => Object.keys(localStorage).filter(k => /own-notes/.test(k)).flatMap(k => JSON.parse(localStorage.getItem(k) || '[]')));
const saved = page => page.evaluate(() => JSON.parse(localStorage.getItem('officekit.records.v1') || '{"savedResults":[]}').savedResults);
const answer = (page, cmd, value) => page.evaluate(([c, x]) => { window.__fn[c] = () => x; }, [cmd, value]);
const wait = (page, cmd) => page.evaluate(c => { window.__fn[c] = () => new Promise((ok, no) => { window.__ok = ok; window.__no = no; }); }, cmd);
const READY_MSG = 'Meeting notes are ready. Review or edit them before sharing.';

test('while a meeting records: a conversation with names and times, two live levels, and the person\'s own notes', async ({ page }) => {
  const { problems, posts } = await start(page);
  await open(page, 'Meeting Notes');
  await record(page);
  for (const line of TALK.split('\n')) await fire(page, 'dictation-meeting-chunk', { text: line });
  await expect(v(page).locator('.cv')).toHaveCount(2); // two people, one turn each
  await expect(v(page).locator('.cv').nth(0)).toHaveAttribute('data-who', 'You');
  await expect(v(page).locator('.cv').nth(1).locator('time')).toHaveText(['00:12', '00:31']);
  await expect(v(page).locator('[data-audlive]')).not.toContainText('[00:');
  await fire(page, 'dictation-meeting-progress', HEALTH);
  await expect(v(page).locator('[data-audtimer]')).toHaveText('01:05');
  const last = side => v(page).locator(`[data-auside="${side}"] .au-bars i`).last().evaluate(e => Number(e.style.getPropertyValue('--h')));
  expect([await last('microphone'), await last('system')]).toEqual([0.8, 0.4]);
  // Typing is never interrupted by what is heard, and a crash finds the notes again by the recording's id.
  const own = v(page).locator('[data-audown]');
  await own.fill('Ask Sam');
  await fire(page, 'dictation-meeting-chunk', { text: '[00:40] You: One more thing.' });
  await own.pressSequentially(' about it');
  await expect(own).toHaveValue('Ask Sam about it');
  expect(await drafts(page)).toEqual([expect.objectContaining({ text: 'Ask Sam about it', recording: 'rec-1' })]);
  expect(await buttonCount(page)).toBeLessThanOrEqual(3);
  await stopRec(page);
  await fire(page, 'dictation-meeting-stopped', stopped());
  await expect(v(page).locator('.pg-msg')).toHaveText(READY_MSG);
  expect(posts[0]).toEqual({ transcript: TALK, own_notes: 'Ask Sam about it' });
  expect(await drafts(page)).toEqual([]); // they are in the saved notes now
  expect(problems).toEqual([]);
});

test('a side that goes silent says so once, and Try again restarts that source', async ({ page }) => {
  await start(page);
  await open(page, 'Meeting Notes');
  await record(page);
  await fire(page, 'dictation-meeting-progress', HEALTH);
  const warn = v(page).locator('[data-auwarn]');
  await expect(warn).toBeHidden();
  await fire(page, 'dictation-meeting-progress', { ...HEALTH, system: 'missing', system_level: 0 });
  await expect(warn).toContainText('This Mac’s audio stopped coming through');
  await expect(warn).toContainText('Your microphone is still recording.');
  await expect(warn).not.toContainText('Report bug');
  await expect(v(page).locator('[data-auside="system"]')).toContainText('Others: no sound');
  await warn.getByText('Try again').click();
  expect(await calls(page, 'dictation_meeting_restart_source')).toEqual([{ source: 'system' }]);
  await page.evaluate(() => { window.__fail.dictation_meeting_restart_source = 'Screen recording is not allowed.'; });
  await warn.getByText('Try again').click();
  await expect(v(page).locator('[data-auerr]')).toHaveText('Screen recording is not allowed.');
  await fire(page, 'dictation-meeting-progress', HEALTH);
  await expect(warn).toBeHidden();
});

test('the recording is deleted only when nothing in it can be lost', async ({ page }) => {
  await start(page);
  await open(page, 'Meeting Notes');
  const gone = () => calls(page, 'dictation_meeting_delete_recording');
  // Part of it could not be transcribed: the sound stays for another try.
  await record(page);
  await fire(page, 'dictation-meeting-stopped', stopped({ failed_seconds: 30 }));
  await expect(v(page).locator('.pg-meta').first()).toContainText('not transcribed, try again in Record');
  expect(await gone()).toEqual([]);
  // The transcript could not be saved: the sound stays, and the page says so.
  await v(page).locator('[data-audmn="again"]').click();
  await record(page);
  await page.evaluate(() => { window.__set = Storage.prototype.setItem; Storage.prototype.setItem = function (k, x) { if (k.includes('history')) throw new Error('full'); return window.__set.call(this, k, x); }; });
  await fire(page, 'dictation-meeting-stopped', stopped({ recording_id: 'rec-2' }));
  await expect(v(page)).toContainText('The transcript could not be saved to History. Copy or download it now.');
  expect(await gone()).toEqual([]);
  // Everything is safe: it goes.
  await page.evaluate(() => { Storage.prototype.setItem = window.__set; });
  await v(page).locator('[data-audmn="again"]').click();
  await record(page);
  await fire(page, 'dictation-meeting-stopped', stopped({ recording_id: 'rec-3' }));
  await expect.poll(gone).toEqual([{ id: 'rec-3' }]);
});

test('the summary made on this Mac goes into the notes; Basic never asks for it, and it can be skipped', async ({ page }) => {
  const { posts } = await start(page);
  await open(page, 'Meeting Notes');
  const summary = { points: [{ text: 'Ship on Friday', at: '00:12' }], decisions: [], actions: [], title: 'Ship on Friday timing' };
  await answer(page, 'meeting_notes_summarize', summary);
  await record(page);
  await fire(page, 'dictation-meeting-stopped', stopped());
  await expect(v(page).locator('.pg-msg')).toHaveText(READY_MSG);
  expect(await calls(page, 'meeting_notes_summarize')).toEqual([{ transcript: TALK, ownNotes: '' }]);
  expect(posts[0].summary).toEqual(summary);
  // With no calendar event the saved notes are named from the summary, with the date.
  const saved = await page.evaluate(() => JSON.parse(localStorage.getItem('officekit.records.v1')).savedResults.filter(x => x.kind === 'meeting-notes'));
  expect(saved.at(-1).title).toMatch(/^Ship on Friday timing · /);
  // A long meeting shows how many parts are read, from the engine, and simple notes can be used at once.
  await wait(page, 'meeting_notes_summarize');
  await v(page).locator('[data-audmn="again"]').click();
  await record(page);
  await fire(page, 'dictation-meeting-stopped', stopped());
  await expect(v(page).locator('.wk')).toContainText('Making the notes');
  await expect(v(page).locator('.wk')).not.toContainText('of');
  await fire(page, 'meeting-notes-progress', { done: 3, parts: 7 });
  await expect(v(page).locator('.wk')).toContainText('3 of 7 parts');
  await v(page).getByText('Use simple notes now').click();
  await expect(v(page).locator('.pg-msg')).toHaveText(READY_MSG);
  expect(posts[1].summary).toBeUndefined();
});

test('Basic in Settings makes the notes without Apple Intelligence', async ({ page }) => {
  const { posts } = await start(page);
  await page.evaluate(() => window.OfficeKitDictation.stores.smart.set('appleSummary', false));
  await open(page, 'Meeting Notes');
  await record(page);
  await fire(page, 'dictation-meeting-stopped', stopped());
  await expect(v(page).locator('.pg-msg')).toHaveText(READY_MSG);
  expect(await calls(page, 'meeting_notes_summarize')).toEqual([]);
  expect(posts).toHaveLength(1);
});

test('an interrupted meeting is finished with real progress, stopped without losing it, or deleted after a question', async ({ page }) => {
  const at = Date.now() - 60_000;
  const { posts } = await start(page, { interrupted: [LEFT], storage: { 'officekit.meeting.own-notes.v1': JSON.stringify([{ at, text: 'My own words', recording: LEFT.id }]) } });
  await open(page, 'Meeting Notes');
  const card = v(page).locator('.au-left');
  await expect(card).toContainText('A meeting was interrupted');
  await expect(card).toContainText('32 minutes are safe on this Mac.');
  expect(await buttonCount(page)).toBeLessThanOrEqual(3);
  await wait(page, 'dictation_meeting_finish_interrupted');
  await card.getByRole('button', { name: 'Make the notes' }).click();
  await expect(v(page).locator('.au-work .wk')).not.toContainText('%');
  await fire(page, 'dictation-transcription-progress', { step: 'transcribing', done_seconds: 600, total_seconds: 1900 });
  await expect(v(page).locator('.au-work')).toContainText('10:00 of 31:40');
  await v(page).locator('[data-austop]').click();
  expect(await calls(page, 'dictation_transcription_stop')).toHaveLength(1);
  await page.evaluate(() => window.__no('Transcription stopped'));
  await expect(v(page).locator('.pg-msg')).toHaveText('Stopped. What is already done is kept, so you can go on later.');
  await expect(card).toBeVisible();
  await card.getByText('Delete', { exact: true }).click();
  await page.locator('#sheet.on').getByRole('button', { name: 'Cancel' }).click();
  expect(await calls(page, 'dictation_meeting_delete_recording')).toEqual([]);
  // Finished: what the person wrote before the crash is in the notes.
  await answer(page, 'dictation_meeting_finish_interrupted', stopped({ recording_id: LEFT.id }));
  await card.getByRole('button', { name: 'Make the notes' }).click();
  await expect(v(page).locator('.pg-msg')).toHaveText(READY_MSG);
  expect(posts[0]).toEqual({ transcript: TALK, own_notes: 'My own words' });
  await expect.poll(() => calls(page, 'dictation_meeting_delete_recording')).toEqual([{ id: LEFT.id }]);
});

test('an interrupted meeting can be deleted', async ({ page }) => {
  await start(page, { interrupted: [LEFT] });
  await open(page, 'Meeting Notes');
  await v(page).locator('.au-left').getByText('Delete', { exact: true }).click();
  await page.locator('#sheet.on').getByRole('button', { name: 'Delete' }).click();
  await expect.poll(() => calls(page, 'dictation_meeting_delete_recording')).toEqual([{ id: LEFT.id }]);
  await expect(v(page).locator('.au-left')).toHaveCount(0);
});

test('when the call app lets go of the microphone a card asks; it never stops by itself, and the setting turns it off', async ({ page }) => {
  await start(page);
  await open(page, 'Meeting Notes');
  await record(page);
  await fire(page, 'dictation-meeting-progress', HEALTH);
  await fire(page, 'meeting-call-ended', { app: 'Zoom' });
  const shown = async () => (await calls(page, 'meeting_result_show')).map(x => x.card);
  expect(await shown()).toEqual([expect.objectContaining({ step: 'call-ended', title: 'Has your call ended?', summary: 'Zoom stopped using the microphone. OfficeKit is still recording, 01:05.' })]);
  expect(await calls(page, 'dictation_meeting_record_stop')).toEqual([]);
  await fire(page, 'meeting-call-back', null);
  expect(await calls(page, 'meeting_result_close')).toHaveLength(1);
  await fire(page, 'meeting-call-ended', { app: 'Zoom' });
  await fire(page, 'meeting-result-action', { id: (await shown()).at(-1).id, action: 'stop-recording' });
  await expect.poll(() => calls(page, 'dictation_meeting_record_stop')).toHaveLength(1);
  await fire(page, 'dictation-meeting-stopped', stopped());
  await expect(v(page).locator('.pg-msg')).toHaveText(READY_MSG);
  await page.evaluate(() => window.OfficeKitDictation.stores.smart.set('askWhenCallEnds', false));
  await v(page).locator('[data-audmn="again"]').click();
  await record(page);
  const before = (await shown()).length;
  await fire(page, 'meeting-call-ended', { app: 'Zoom' });
  expect(await shown()).toHaveLength(before);
});

test('notes and transcript are changed where they stand; a changed transcript keeps the notes and offers new ones', async ({ page }) => {
  await start(page);
  await open(page, 'Meeting Notes');
  await record(page);
  await fire(page, 'dictation-meeting-stopped', stopped());
  await expect(v(page).locator('.pg-msg')).toHaveText(READY_MSG);
  const line = v(page).locator('.nt[data-s="Decisions"] [data-nt]').first();
  await line.fill('Ship on Friday');
  await line.press('Enter');
  await page.keyboard.type('Keep the old page');
  await expect.poll(async () => (await saved(page))[0].result.markdown).toContain('- Keep the old page');
  expect(await saved(page)).toHaveLength(1);
  expect((await saved(page))[0].result.markdown).toMatch(/- .*Ship on Friday\n- Keep the old page/);
  await v(page).getByRole('tab', { name: 'Transcript' }).click();
  await v(page).locator('[data-cvl="1"]').fill('We decided to ship on Monday.');
  await expect(v(page).locator('.pg-msg')).toHaveText('The transcript changed. Make the notes again from the Notes tab.');
  await v(page).getByRole('tab', { name: 'Notes', exact: true }).click();
  await expect(v(page)).toContainText('The transcript changed after these notes were made.');
  await expect(v(page).locator('[data-notes]')).toContainText('Keep the old page');
});

test('opening a transcript whose notes were never saved goes on with them', async ({ page }) => {
  const now = new Date().toISOString();
  const { posts } = await start(page, { history: [{ id: 'h1', text: TALK, source: 'meeting', createdAt: now }], storage: { 'officekit.meeting.own-notes.v1': JSON.stringify([{ at: Date.now() - 1000, text: 'Mine', history: 'h1' }]) } });
  await open(page, 'Voice Transcription');
  await v(page).getByRole('tab', { name: 'History' }).click();
  await expect(v(page).locator('.pg-htext')).toContainText('Morning all.');
  await expect(v(page).locator('.pg-htext')).not.toContainText('[00:04]');
  await v(page).locator('a[data-audopen="h1"]').click();
  await expect(page.locator('#crumbs b')).toHaveText('Meeting notes');
  await expect(v(page).locator('.pg-msg')).toHaveText(READY_MSG);
  expect(posts).toEqual([{ transcript: TALK, own_notes: 'Mine' }]);
});

test('a file shows the time done out of its length, only time spent when the engine cannot say, and Stop stops the engine', async ({ page }) => {
  await start(page);
  await open(page, 'Voice Transcription');
  await v(page).getByRole('tab', { name: 'Transcribe a file' }).click();
  await wait(page, 'dictation_transcribe_audio_file');
  await v(page).locator('[data-aud="file"]').click();
  const work = v(page).locator('.au-work');
  await expect(work.locator('[data-austop]')).toHaveCount(0); // the picker is open, nothing runs yet
  await fire(page, 'dictation-transcription-progress', { step: 'transcribing', done_seconds: null, total_seconds: 245 });
  await expect(work).toContainText('Turning speech into text');
  await expect(work).not.toContainText(/%|04:05/);
  await fire(page, 'dictation-transcription-progress', { step: 'transcribing', done_seconds: 80, total_seconds: 245 });
  await expect(work).toContainText('01:20 of 04:05');
  expect(await buttonCount(page)).toBeLessThanOrEqual(3);
  await work.getByRole('button', { name: 'Stop' }).click();
  await expect(work.locator('[data-austop]')).toBeDisabled();
  expect(await calls(page, 'dictation_transcription_stop')).toHaveLength(1);
  await page.evaluate(() => window.__no('Transcription stopped'));
  await expect(v(page).locator('.pg-fmsg')).toHaveText('Stopped. Nothing was saved, and your file is unchanged.');
  expect(await page.evaluate(() => localStorage.getItem('officekit.dictation.history.v1'))).toBeNull();
});

const week = [1, 2, 3, 4].map(i => session({ id: `s${i}`, startedAt: `2026-12-1${i}T10:00:00Z`, recognizedWords: 200, fillerWords: 12 - i * 2, paceWpm: [150, 148, 155, 172][i - 1], corrections: i === 4 ? [{ said: 'more better', better: 'better', why: 'Already compares', times: 2 }] : [] }));

test('Speech Coach leads with one thing to improve, what was said and what is better, and a trend with its values', async ({ page }) => {
  const { problems } = await start(page, { notes: week });
  await open(page, 'Speech Coach');
  await expect(v(page).locator('.co-h')).toHaveText('Slow down a little');
  await expect(v(page).locator('.co-hero')).toContainText('You spoke at 172 words a minute. Your range is 110 to 160.');
  await expect(v(page).locator('.co-fix li')).toHaveCount(1);
  await expect(v(page).locator('.co-fix')).toContainText('said twice');
  await expect(v(page).locator('.co-line .pt')).toHaveCount(4);
  await v(page).locator('.co-line .hit i').first().hover();
  await expect(page.locator('#nltip, .nl-tip, [role="tooltip"]').first()).toContainText('5.0 in 100');
  await v(page).getByRole('button', { name: 'Pace', exact: true }).click();
  await expect(v(page).locator('.co-zone')).toContainText('Your range');
  // An earlier session opens from the picture, and says it is not the last one.
  await v(page).locator('.co-line .hit i').first().click();
  await expect(v(page).locator('.co-h')).toHaveText('Pause instead of saying “um”');
  await v(page).getByText('Back to your last session').click();
  await expect(v(page).locator('.co-h')).toHaveText('Slow down a little');
  expect(await buttonCount(page)).toBeLessThanOrEqual(3);
  expect(problems).toEqual([]);
});

test('Speech Coach with no sessions says what will be shown and shows no numbers', async ({ page }) => {
  await start(page);
  await open(page, 'Speech Coach');
  await expect(v(page)).toContainText('Speak, then see how it went');
  await expect(v(page).locator('.co-nums,.co-line')).toHaveCount(0);
  await expect(v(page).getByRole('button', { name: 'Start a practice session' })).toBeEnabled();
});

for (const [id, crumb] of [['voice_transcription', 'Speech to text'], ['meeting_notes', 'Meeting notes']]) {
  test(`a recording picked on the tool choice is read at once by ${crumb}, and can be tried again`, async ({ page }) => {
    await start(page);
    await page.route('**/api/file-selections/sel-a**', r => r.fulfill({ json: { id: 'sel-a', displayNames: [], access: 'read', expiresAt: 0, offset: 0, hasMore: false, files: [{ id: 'f1', name: 'Interview.m4a', size_bytes: 4e6 }] } }));
    await page.evaluate(() => { const queue = [{ id: 'sel-a', intakeSource: 'open_with' }]; window.__fn.file_intake_pending = () => queue.splice(0); });
    await fire(page, 'officekit-file-intake', null);
    await wait(page, 'dictation_transcribe_audio_file');
    await page.locator(`#v-intake [data-ok-pick="${id}"]`).click();
    await expect(v(page).locator('.au-work')).toContainText('Interview.m4a');
    expect(await calls(page, 'dictation_transcribe_audio_file')).toEqual([{ picked: { selectionId: 'sel-a', fileId: 'f1', fileName: 'Interview.m4a' } }]);
    await page.evaluate(() => window.__no('Prepare the selected local speech model before transcribing audio'));
    await expect(v(page).locator('.drop')).toContainText('Interview.m4a');
    await v(page).getByText('Try again', { exact: true }).click();
    await expect.poll(async () => (await calls(page, 'dictation_transcribe_audio_file')).at(-1)).toEqual({ picked: { selectionId: 'sel-a', fileId: 'f1', fileName: 'Interview.m4a' } });
    await page.evaluate(() => window.__ok({ text: 'We ship on Friday.' }));
    await expect(v(page).locator('.rcard')).toBeVisible();
  });
}
