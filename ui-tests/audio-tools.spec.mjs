import { expect, test } from '@playwright/test';
import { routeAuthenticatedApi, waitForAppReady } from './authenticated-app.mjs';

// Voice Transcription, Meeting Notes and Speech Coach as three tools (approved mock voice-transcription-revamp, 2026-12-04).
// A fake desktop bridge stands in for the native recorder; the notes come from the real local API.

const countedButtons = page => page.locator('#tab-dictate').evaluate(root => [...root.querySelectorAll('button')]
  .filter(button => button.getClientRects().length && getComputedStyle(button).visibility !== 'hidden')
  .filter(button => !button.matches('.ok-text-link, .ok-segment, .ok-row-action, [role="tab"], [aria-pressed]'))
  .map(button => button.textContent.trim()));

async function installDesktop(page, overrides = {}) {
  await page.evaluate(options => {
    window.__calls = [];
    const state = {
      model: { model_id: 'parakeet_v3', model: 'Parakeet v3', state: 'ready' },
      microphone: 'granted', accessibility: 'granted', screen: 'granted', listenIn: false,
      ...options,
    };
    window.__desktop = state;
    window.__TAURI__ = { core: { invoke: async (command, args) => {
      window.__calls.push([command, args ?? null]);
      if (command === 'dictation_model_status') return state.model;
      if (command === 'dictation_microphone_permission') return { permission: state.microphone, input_available: true };
      if (command === 'dictation_accessibility_permission') return { permission: state.accessibility };
      if (command === 'dictation_screen_recording_permission') return { permission: state.screen };
      if (command === 'dictation_hotkey_status') return { state: 'disabled', key: 'left_option' };
      if (command === 'ergonomics_get_state') return state.calendar ? { calendar: { selectedEvent: state.calendar } } : {};
      if (command === 'speech_coach_status') return { settings: { enabled: true, paused: false, context: 'casual', focus: 'pace', targetPaceMin: 110, targetPaceMax: 160, placement: 'top_center', overlayVisible: true }, state: 'enabled', languageModelAvailable: false };
      if (command === 'speech_coach_notes') return state.sessions || [];
      if (command === 'speech_coach_rules') return [];
      if (command === 'quick_controls_status') return { listenIn: state.listenIn };
      if (command === 'quick_controls_set_tool') { state.listenIn = args.enabled; return { listenIn: state.listenIn }; }
      if (command === 'meeting_notes_summarize') { if (!state.summary) throw 'The summary could not be made on this Mac'; return state.summary; }
      if (command === 'dictation_meeting_interrupted') return state.interrupted || [];
      if (command === 'dictation_meeting_delete_recording') { state.interrupted = (state.interrupted || []).filter(item => item.id !== args.id); return null; }
      if (command === 'dictation_meeting_finish_interrupted') {
        if (state.finishError) throw state.finishError;
        return { duration_seconds: 1440, text: 'We decided to ship on Friday. Action item: Sam books the room.', translated_text: null, recording_id: args.id, failed_seconds: state.failedSeconds || 0, owner: 'meeting' };
      }
      if (command === 'dictation_transcribe_audio_file') return { text: 'We agreed to ship on Thursday. Action: Priya sends the invoice.' };
      return null;
    } } };
  }, overrides);
}

async function openTool(page, toolId, desktop) {
  await routeAuthenticatedApi(page);
  await page.goto('/');
  await waitForAppReady(page);
  if (desktop) await installDesktop(page, desktop === true ? {} : desktop);
  await page.evaluate(id => selectSearchTool(id), toolId);
  await expect(page.locator('#tab-dictate')).toBeVisible();
}

async function record(page, words, seconds = 12) {
  await page.locator('#meeting-record-toggle').click();
  await expect(page.locator('#meeting-record-btn-text')).toHaveText('Stop recording');
  await page.evaluate(([text, duration]) => {
    handleNativeMeetingChunk({ payload: { text } });
    handleNativeMeetingProgress({ payload: { duration_seconds: duration } });
  }, [words, seconds]);
  await expect(page.locator('#meeting-timer')).toHaveText(`00:${String(seconds).padStart(2, '0')}`);
  await expect(page.locator('#dictation-live-transcript')).toContainText(words);
  expect(await countedButtons(page)).toEqual(['Stop recording']);
  await expect(page.locator('#audio-related')).toBeHidden();
  await page.locator('#meeting-record-toggle').click();
  await page.evaluate(duration => handleNativeMeetingStopped({ payload: { duration_seconds: duration } }), seconds);
}

test('the three audio tools have their own tabs, a status line and Related links to each other', async ({ page }) => {
  await openTool(page, 'voice_transcription', true);
  await expect(page.locator('#audio-tool-title')).toHaveText('Voice Transcription');
  await expect(page.locator('#audio-panel-tabs [role="tab"]')).toHaveText(['Record', 'Transcribe a file', 'History']);
  await expect(page.locator('#audio-ready')).toContainText('Ready · Parakeet v3 · Auto-detect · Microphone');
  await expect(page.locator('#audio-related a')).toHaveText(['Meeting Notes', 'Speech Coach']);
  expect(await countedButtons(page)).toEqual(['Start recording']);

  await page.locator('#audio-related a', { hasText: 'Meeting Notes' }).click();
  await expect(page.locator('#audio-tool-title')).toHaveText('Meeting Notes');
  await expect(page.locator('#audio-panel-tabs [role="tab"]')).toHaveText(['Record', 'Import a recording', 'Saved meetings']);
  await expect(page.locator('input[name="meeting-audio-source"][value="dual"]')).toBeChecked();
  await expect(page.locator('#audio-ready')).toContainText('Microphone + Mac audio');
  await expect(page.locator('#audio-related a')).toHaveText(['Voice Transcription', 'Speech Coach']);
  expect(await countedButtons(page)).toEqual(['Start recording']);

  await page.locator('#audio-related a', { hasText: 'Speech Coach' }).click();
  await expect(page.locator('#audio-tool-title')).toHaveText('Speech Coach');
  await expect(page.locator('#audio-panel-tabs [role="tab"]')).toHaveText(['Overview', 'Sessions']);
  await expect(page.locator('#audio-ready')).toContainText('Live cues are on in every app');
  expect(await countedButtons(page)).toEqual(['Start a practice session']);
  await page.locator('#audio-panel-tabs [role="tab"]', { hasText: 'Sessions' }).click();
  expect(await countedButtons(page)).toEqual([]);
  await expect(page.locator('#speech-coach-clear')).toHaveText('Clear coach history');
});

test('the setup checklist appears only while something is missing, and its actions are row actions', async ({ page }) => {
  await openTool(page, 'voice_transcription', { model: { model_id: 'parakeet_v3', model: 'Parakeet v3', state: 'not_installed' }, microphone: 'not_determined' });
  await expect(page.locator('#audio-setup')).toBeVisible();
  await expect(page.locator('#audio-setup-title')).toHaveText('2 steps before you can record');
  await expect(page.locator('#audio-ready')).toBeHidden();
  await expect(page.locator('#audio-record')).toBeHidden();
  await expect(page.locator('#audio-setup [data-audio-step]:visible')).toHaveCount(3);
  expect(await countedButtons(page)).toEqual([]);
  await page.evaluate(() => { window.__desktop.model = { ...window.__desktop.model, state: 'ready' }; window.__desktop.microphone = 'granted'; });
  await page.evaluate(() => OfficeKitAudio.refresh());
  await expect(page.locator('#audio-setup')).toBeHidden();
  await expect(page.locator('#audio-ready')).toBeVisible();

  await page.locator('#audio-ready-link').click();
  await expect(page.locator('#tab-settings')).toBeVisible();
  await expect(page.locator('[data-settings-pane="dictation"]')).toBeVisible();
  await expect(page.locator('#dictation-hotkey-choice')).toBeVisible();
});

test('a voice recording shows its transcript with Copy and Download, saved to History automatically', async ({ page }) => {
  await page.context().grantPermissions(['clipboard-read', 'clipboard-write']).catch(() => {});
  await openTool(page, 'voice_transcription', true);
  await record(page, 'Remind me to call the bank tomorrow');
  await expect(page.locator('#audio-result')).toBeVisible();
  await expect(page.locator('#dictate-transcript')).toHaveValue('Remind me to call the bank tomorrow');
  await expect(page.locator('#audio-result-saved')).toHaveText('Saved to History');
  await expect(page.locator('#audio-result-length')).toHaveText('12 s');
  await expect(page.locator('#audio-result-tabs')).toBeHidden();
  expect(await countedButtons(page)).toEqual(['Copy', 'Download .txt']);
  await expect(page.locator('#audio-result .ok-audio-meta a')).toHaveText(['Edit', 'Start a new recording', 'Delete']);
  await page.locator('#audio-result-copy').click();
  await expect(page.locator('#audio-result-copy')).toHaveText('Copied ✓');
  await expect(page.locator('#audio-result-copy')).toHaveText('Copy', { timeout: 3000 });

  const history = await page.evaluate(() => JSON.parse(localStorage.getItem('officekit.dictation.history.v1')));
  expect(history[0]).toMatchObject({ text: 'Remind me to call the bank tomorrow', source: 'meeting', tool: 'voice' });

  await page.locator('#audio-result-new').click();
  await expect(page.locator('#audio-record')).toBeVisible();
  await page.locator('#audio-panel-tabs [role="tab"]', { hasText: 'History' }).click();
  const row = page.locator('#dictation-history-list li').first();
  await expect(row.locator('.ok-audio-kind')).toHaveText('RECORDING');
  expect(await countedButtons(page)).toEqual([]);
  await row.locator('.dictation-history-open').click();
  await expect(page.locator('#audio-result')).toBeVisible();
  page.once('dialog', dialog => dialog.accept());
  await page.locator('#audio-result-delete').click();
  await expect(page.locator('#audio-history')).toBeVisible();
  await expect(page.locator('#dictation-history-list li')).toHaveCount(0);
});

test('Meeting Notes makes the notes when a recording stops, names them after the calendar meeting and saves them', async ({ page }) => {
  await openTool(page, 'meeting_notes', { calendar: { id: 'e1', title: 'Weekly planning', start: Math.floor(Date.now() / 1000) + 300 } });
  await expect(page.locator('#audio-mic-hint')).toContainText('Weekly planning');
  await record(page, 'We decided to ship on Thursday. Action item: Priya sends the invoice by Friday.', 30);
  await expect(page.locator('#notes-result')).toBeVisible();
  await expect(page.locator('#notes-markdown-output')).not.toHaveValue('');
  await expect(page.locator('#audio-result-tabs [role="tab"]:visible')).toHaveText(['Notes', 'Transcript']);
  await expect(page.locator('#audio-result-saved')).toHaveText('Saved to Saved meetings');
  expect(await countedButtons(page)).toEqual(['Copy', 'Download .md']);
  expect(await page.evaluate(() => __calls.find(([command]) => command === 'dictation_meeting_record_start')[1])).toEqual({ source: 'dual', owner: 'meeting' });
  const saved = await page.evaluate(() => officekitRecordStore.read().state.savedResults.filter(item => item.kind === 'meeting-notes'));
  expect(saved).toHaveLength(1);
  expect(saved[0].title).toBe('Weekly planning');
  expect(saved[0].inputs).toEqual({});
  expect(Object.keys(saved[0].result)).toEqual(['markdown']);

  await page.locator('#audio-result-tabs [role="tab"]', { hasText: 'Transcript' }).click();
  expect(await countedButtons(page)).toEqual(['Copy', 'Download .txt']);
  await expect(page.locator('#dictation-transcript-status')).not.toBeEmpty();
  await page.locator('#audio-result-new').click();
  // The result's status line leaves with the result.
  await expect(page.locator('#dictation-transcript-status')).toBeEmpty();
  await page.locator('#audio-panel-tabs [role="tab"]', { hasText: 'Saved meetings' }).click();
  await expect(page.locator('#audio-saved-list li')).toHaveCount(1);
  await page.locator('#audio-saved-list li a', { hasText: 'Open' }).click();
  await expect(page.locator('#audio-result-tabs')).toBeHidden();
  await expect(page.locator('#notes-markdown-output')).not.toHaveValue('');
});

test('Meeting Notes records the microphone only when chosen, and asks for Mac audio only when it is recorded', async ({ page }) => {
  await openTool(page, 'meeting_notes', { screen: 'denied' });
  await expect(page.locator('#audio-setup')).toBeVisible();
  await expect(page.locator('[data-audio-step="screen"]')).toBeVisible();
  await expect(page.locator('#meeting-system-audio-perm-btn')).toHaveClass(/ok-row-action/);
  await page.evaluate(() => { document.querySelector('input[name="meeting-audio-source"][value="microphone"]').checked = true; handleMeetingAudioSourceChange('microphone'); });
  await expect(page.locator('#audio-setup')).toBeHidden();
  await page.locator('#meeting-record-toggle').click();
  expect(await page.evaluate(() => __calls.find(([command]) => command === 'dictation_meeting_record_start')[1])).toEqual({ source: 'microphone', owner: 'meeting' });
});

const RECORDING = '7d9f2c1e-52ab-4c3d-9e8f-0123456789ab';
const deleted = page => page.evaluate(() => __calls.filter(([command]) => command === 'dictation_meeting_delete_recording').map(([, args]) => args.id));

test('a meeting shows both sides, names the one that went silent and lets the person try again', async ({ page }) => {
  await openTool(page, 'meeting_notes', true);
  await page.locator('#meeting-record-toggle').click();
  const progress = health => page.evaluate(payload => handleNativeMeetingProgress({ payload }), { duration_seconds: 5, microphone_level: 0.4, system_level: 0.8, microphone: 'ok', system: 'ok', recoverable: true, ...health });
  await progress({});
  await expect(page.locator('#audio-sides li:visible')).toHaveText(['You', 'Others']);
  await expect(page.locator('#audio-wave')).toBeHidden();
  await expect(page.locator('[data-audio-side="system"] .ok-audio-level i')).toHaveAttribute('style', /width: 80%/);
  await expect(page.locator('#audio-source-warning')).toBeHidden();
  await progress({ system: 'missing', system_level: 0 });
  await expect(page.locator('#audio-sides li:visible')).toHaveText(['You', 'Others: no sound']);
  await expect(page.locator('#audio-source-warning')).toContainText('Your microphone is still recording.');
  expect(await countedButtons(page)).toEqual(['Stop recording']);
  await page.locator('#audio-source-retry').click();
  expect(await page.evaluate(() => __calls.find(([command]) => command === 'dictation_meeting_restart_source')[1])).toEqual({ source: 'system' });
  // The other side goes too, and comes back: the text follows although the title stays the same.
  await progress({ microphone: 'missing' });
  await expect(page.locator('#audio-source-warning-detail')).toHaveText('This Mac’s audio is still recording.');
  await progress({ microphone: 'missing', system: 'missing' });
  await expect(page.locator('#audio-source-warning-detail')).toHaveText('Nothing is being recorded until it comes back.');
  await progress({ microphone: 'missing' });
  await expect(page.locator('#audio-source-warning-detail')).toHaveText('This Mac’s audio is still recording.');
  await progress({});
  await expect(page.locator('#audio-source-warning')).toBeHidden();
  // Stop recording stays readable on glass, where panels are see-through.
  await page.evaluate(() => { document.documentElement.dataset.windowGlass = 'clear'; });
  await expect.poll(() => page.locator('#meeting-record-toggle').evaluate(button => {
    const probe = document.createElement('i'); probe.style.color = 'var(--ok-on-accent)'; button.parentNode.append(probe);
    const wanted = getComputedStyle(probe).color; probe.remove();
    return /^rgb\(/.test(wanted) && getComputedStyle(button).color === wanted;
  })).toBe(true);
});

test('the recorder’s transcript replaces the live words, and its audio is deleted only once that is saved', async ({ page }) => {
  await openTool(page, 'meeting_notes', true);
  const stop = async payload => {
    await page.locator('#meeting-record-toggle').click();
    await page.evaluate(() => handleNativeMeetingChunk({ payload: { text: 'second part' } }));
    await page.evaluate(value => handleNativeMeetingStopped({ payload: value }), { duration_seconds: 30, translated_text: null, owner: 'meeting', recording_id: '7d9f2c1e-52ab-4c3d-9e8f-0123456789ab', failed_seconds: 0, ...payload });
  };
  await stop({ text: 'first part second part', failed_seconds: 12 });
  await expect(page.locator('#dictate-transcript')).toHaveValue('first part second part');
  await expect(page.locator('#audio-result-saved')).toContainText('12 s not transcribed');
  expect(await deleted(page)).toEqual([]);
  await page.locator('#audio-result-new').click();

  await page.evaluate(() => { window.__setItem = Storage.prototype.setItem; Storage.prototype.setItem = function set(key, value) { if (key === 'officekit.dictation.history.v1') throw new Error('full'); return window.__setItem.call(this, key, value); }; });
  await stop({ text: 'could not be saved' });
  expect(await deleted(page), 'an unsaved transcript keeps its recording').toEqual([]);
  // It is offered again without leaving the tool.
  await page.evaluate(id => { window.__desktop.interrupted = [{ id, startedAt: Math.floor(Date.now() / 1000) - 60, seconds: 30, owner: 'meeting' }]; }, RECORDING);
  await expect.poll(() => page.evaluate(() => __calls.filter(([command]) => command === 'dictation_meeting_interrupted').length)).toBeGreaterThan(1);
  await page.waitForTimeout(1100);
  await page.evaluate(() => { Storage.prototype.setItem = window.__setItem; });
  await page.locator('#audio-result-new').click();
  await expect(page.locator('#audio-interrupted')).toBeVisible();
  await page.evaluate(() => { window.__desktop.interrupted = []; return OfficeKitAudio.refresh(); });

  await stop({ text: 'all of it' });
  await expect.poll(() => deleted(page)).toEqual([RECORDING]);
  await page.locator('#audio-result-new').click();

  // The missing part has no saved audio: trying again is not offered, and nothing is kept for it.
  await stop({ text: 'the disk was full', failed_seconds: 10, can_retry: false });
  await expect(page.locator('#audio-result-saved')).toContainText('10 s not transcribed');
  await expect(page.locator('#audio-result-saved')).not.toContainText('try again');
  await expect.poll(() => deleted(page)).toEqual([RECORDING, RECORDING]);
});

test('a meeting is written as timed lines with who spoke, and a call that ends asks before stopping', async ({ page }) => {
  await openTool(page, 'meeting_notes', true);
  await page.locator('#meeting-record-toggle').click();
  const chunk = text => page.evaluate(value => handleNativeMeetingChunk({ payload: { text: value, owner: 'meeting' } }), text);
  await chunk('[00:05] Others: Can we ship on Friday?\n[00:09] You: Yes.');
  await chunk('[00:12] Others: Sam will book the room.');
  await expect(page.locator('#dictation-live-transcript')).toHaveText('[00:05] Others: Can we ship on Friday?\n[00:09] You: Yes.\n[00:12] Others: Sam will book the room.', { useInnerText: true });
  const cards = () => page.evaluate(() => __calls.filter(([command]) => command === 'meeting_result_show').map(([, args]) => args.card.step));
  await page.evaluate(() => handleMeetingCallEnded({ payload: { app: 'Zoom' } }));
  expect(await cards()).toEqual(['call-ended']);
  await expect(page.locator('#meeting-record-toggle')).toHaveText('Stop recording');

  // Turned off in Settings › Dictation: the next call that ends is not asked about.
  await page.evaluate(() => { const box = document.getElementById('dictation-ask-when-call-ends'); box.checked = false; box.dispatchEvent(new Event('change')); });
  await page.evaluate(() => handleMeetingCallEnded({ payload: { app: 'Zoom' } }));
  expect(await cards()).toEqual(['call-ended']);
  await page.evaluate(() => officekitMeetingCard().act({ id: officekitMeetingCard().current().id, action: 'stop-recording' }));
  await expect.poll(() => page.evaluate(() => __calls.some(([command]) => command === 'dictation_meeting_record_stop'))).toBe(true);
});

test('own notes sit beside the transcript, go into the notes, and guide the summary made on this Mac', async ({ page }) => {
  const summary = { points: ['The beta is close'], decisions: [{ text: 'Ship on Friday', time: '10:33', speaker: 'Others' }], action_items: [{ text: 'Turn it off today', time: '10:44', speaker: 'You' }], skipped: 0, parts: 1 };
  await openTool(page, 'meeting_notes', { summary });
  await expect(page.locator('#meeting-own-notes')).toBeHidden();
  await page.locator('#meeting-record-toggle').click();
  await page.locator('#meeting-own-notes').fill('Beta Friday');
  expect(await countedButtons(page)).toEqual(['Stop recording']);
  const drafts = () => page.evaluate(() => JSON.parse(localStorage.getItem('officekit.meeting.own-notes.v1') || '[]').map(draft => draft.text));
  expect(await drafts()).toEqual(['Beta Friday']);
  await page.evaluate(() => handleNativeMeetingStopped({ payload: { duration_seconds: 700, text: '[10:33] Others: Ship on Friday.', translated_text: null, owner: 'meeting', recording_id: null, failed_seconds: 0 } }));
  const notes = page.locator('#notes-markdown-output');
  await expect(notes).toHaveValue(/Summary by Apple Intelligence on this Mac/);
  await expect(notes).toHaveValue(/## Decisions\n- Ship on Friday \(10:33\)/);
  await expect(notes).toHaveValue(/- \[ \] You: Turn it off today/);
  await expect(notes).toHaveValue(/## Your Notes\n\nBeta Friday/);
  await expect(page.locator('#audio-result-saved')).toHaveText('Saved to Saved meetings');
  expect(await drafts(), 'saved with the notes').toEqual([]);
  expect(await page.evaluate(() => __calls.find(([command]) => command === 'meeting_notes_summarize')[1])).toEqual({ transcript: '[10:33] Others: Ship on Friday.', ownNotes: 'Beta Friday' });

  // Basic in Settings › Dictation: the model is not asked.
  await page.locator('#audio-result-new').click();
  await page.evaluate(() => { const select = document.getElementById('dictation-meeting-summary'); select.value = 'basic'; select.dispatchEvent(new Event('change')); });
  await page.locator('#meeting-record-toggle').click();
  await expect(page.locator('#meeting-own-notes')).toHaveValue('');
  await page.evaluate(() => handleNativeMeetingStopped({ payload: { duration_seconds: 9, text: '[00:05] You: We agreed to ship.', translated_text: null, owner: 'meeting', recording_id: null, failed_seconds: 0 } }));
  await expect(notes).toHaveValue(/Picked out by keyword rules on this Mac/);
  expect(await page.evaluate(() => __calls.filter(([command]) => command === 'meeting_notes_summarize').length)).toBe(1);
});

test('own notes survive a crash with the recording they belong to, and are kept when nothing was heard', async ({ page }) => {
  const startedAt = Math.floor(Date.now() / 1000) - 3600;
  await page.addInitScript(at => localStorage.setItem('officekit.meeting.own-notes.v1', JSON.stringify([{ at: (at + 1) * 1000, text: 'Another meeting' }, { at: (at + 2) * 1000, text: 'Ask about pricing', recording: '7d9f2c1e-52ab-4c3d-9e8f-0123456789ab' }])), startedAt);
  await openTool(page, 'meeting_notes', { interrupted: [{ id: RECORDING, startedAt, seconds: 1440, owner: 'meeting' }] });
  await page.locator('#audio-interrupted-finish').click();
  const notes = page.locator('#notes-markdown-output');
  await expect(notes).toHaveValue(/## Your Notes\n\nAsk about pricing/);
  const left = await page.evaluate(() => JSON.parse(localStorage.getItem('officekit.meeting.own-notes.v1')).map(draft => draft.text));
  expect(left, 'a draft without a recording is never guessed or removed').toEqual(['Another meeting']);
  await page.locator('#audio-result-new').click();

  await page.locator('#meeting-record-toggle').click();
  await page.locator('#meeting-own-notes').fill('Nobody joined');
  await page.evaluate(() => handleNativeMeetingStopped({ payload: { duration_seconds: 9, text: '', translated_text: null, owner: 'meeting', recording_id: null, failed_seconds: 0 } }));
  await expect(notes).toHaveValue(/## Your Notes\n\nNobody joined/);
});

test('own notes belong to one recording, and History leads back to them when the notes were never saved', async ({ page }) => {
  const OTHER = '8d9f2c1e-52ab-4c3d-9e8f-0123456789ab';
  const startedAt = Math.floor(Date.now() / 1000) - 3600;
  await page.addInitScript(([at, other]) => {
    if (localStorage.getItem('seeded')) return;
    localStorage.setItem('seeded', '1');
    localStorage.setItem('officekit.meeting.own-notes.v1', JSON.stringify([{ at: (at + 2) * 1000, text: 'Of the other meeting', recording: other }, { at: Date.now() - 8 * 86_400_000, text: 'Expired' }]));
  }, [startedAt, OTHER]);
  const drafts = () => page.evaluate(() => JSON.parse(localStorage.getItem('officekit.meeting.own-notes.v1') || '[]'));
  await openTool(page, 'meeting_notes', { interrupted: [{ id: RECORDING, startedAt, seconds: 1440, owner: 'meeting' }] });
  expect((await drafts()).map(draft => draft.text), 'an expired draft is deleted, not hidden').toEqual(['Of the other meeting']);
  await page.locator('#audio-interrupted-finish').click();
  const notes = page.locator('#notes-markdown-output');
  await expect(notes).toHaveValue(/ship on Friday/);
  await expect(notes).not.toHaveValue(/Of the other meeting/);
  expect((await drafts()).map(draft => draft.recording)).toEqual([OTHER]);
  await page.locator('#audio-result-new').click();

  // OfficeKit closes while the notes are being made: the transcript is in History and the recording is gone.
  await page.route('**/api/dictate/format-notes', () => {});
  await page.locator('#meeting-record-toggle').click();
  await page.locator('#meeting-own-notes').fill('Ask about pricing');
  await page.evaluate(id => handleNativeMeetingProgress({ payload: { duration_seconds: 5, recording_id: id } }), RECORDING);
  expect((await drafts())[0]).toMatchObject({ text: 'Ask about pricing', recording: RECORDING });
  await page.evaluate(id => handleNativeMeetingStopped({ payload: { duration_seconds: 60, text: '[00:05] You: We agreed to ship on Monday.', translated_text: null, owner: 'meeting', recording_id: id, failed_seconds: 0 } }), RECORDING);
  await expect.poll(async () => (await deleted(page)).length).toBe(2);
  const { history } = (await drafts())[0];
  expect(history).toBeTruthy();
  await page.unroute('**/api/dictate/format-notes');
  await openTool(page, 'voice_transcription', true);
  await page.evaluate(id => openDictationHistoryEntry(id), history);
  await expect(page.locator('#audio-tool-title')).toHaveText('Meeting Notes');
  await expect(notes).toHaveValue(/## Your Notes\n\nAsk about pricing/);
  await expect(page.locator('#audio-result-saved')).toHaveText('Saved to Saved meetings');
  expect((await drafts()).map(draft => draft.recording), 'saved with the notes').toEqual([OTHER]);
});

test('the audio stays until the notes are saved when the own notes could not be tied to History', async ({ page }) => {
  await openTool(page, 'meeting_notes', true);
  let release; const held = new Promise(resolve => { release = resolve; });
  await page.route('**/api/dictate/format-notes', async route => { await held; await route.fallback(); });
  await page.locator('#meeting-record-toggle').click();
  await page.locator('#meeting-own-notes').fill('Ask about pricing');
  await page.evaluate(id => {
    handleNativeMeetingProgress({ payload: { duration_seconds: 5, recording_id: id } });
    const save = Storage.prototype.setItem;
    Storage.prototype.setItem = function (key, value) {
      if (key === 'officekit.meeting.own-notes.v1' && value.includes('"history"')) throw new DOMException('Full', 'QuotaExceededError');
      return save.call(this, key, value);
    };
    handleNativeMeetingStopped({ payload: { duration_seconds: 60, text: '[00:05] You: We agreed to ship on Monday.', translated_text: null, owner: 'meeting', recording_id: id, failed_seconds: 0 } });
  }, RECORDING);
  await page.waitForTimeout(500);
  expect(await deleted(page), 'nothing else leads back to the notes yet').toEqual([]);
  release();
  await expect(page.locator('#notes-markdown-output')).toHaveValue(/## Your Notes\n\nAsk about pricing/);
  await expect.poll(() => deleted(page)).toEqual([RECORDING]);
});

test('an interrupted meeting can be finished or deleted from Record, with two buttons at most', async ({ page }) => {
  const interrupted = [{ id: RECORDING, startedAt: Math.floor(Date.now() / 1000) - 60, seconds: 1440, owner: 'meeting' }];
  await openTool(page, 'meeting_notes', { interrupted, finishError: 'The speech model could not be loaded. The recording is still saved' });
  await expect(page.locator('#audio-interrupted')).toContainText('24 minutes are safe on this Mac.');
  expect(await countedButtons(page)).toEqual(['Make the notes', 'Start recording']);
  await expect(page.locator('#meeting-record-toggle')).toHaveClass(/btn-outline/);
  await page.locator('#audio-interrupted-finish').click();
  await expect(page.locator('#meeting-record-error')).toContainText('still saved');
  await expect(page.locator('#audio-interrupted')).toBeVisible();

  await page.evaluate(() => { window.__desktop.finishError = null; });
  await page.locator('#audio-interrupted-finish').click();
  await expect(page.locator('#notes-markdown-output')).toHaveValue(/ship on Friday/);
  await expect(page.locator('#audio-result-saved')).toHaveText('Saved to Saved meetings');
  await expect.poll(() => deleted(page)).toEqual([RECORDING]);
  await page.locator('#audio-result-new').click();
  await expect(page.locator('#audio-interrupted')).toBeHidden();
  expect(await countedButtons(page)).toEqual(['Start recording']);

  await page.evaluate(items => { window.__desktop.interrupted = items; return OfficeKitAudio.refresh(); }, interrupted);
  page.once('dialog', dialog => dialog.accept());
  await page.locator('#audio-interrupted-delete').click();
  await expect(page.locator('#audio-interrupted')).toBeHidden();
  expect(await deleted(page)).toEqual([RECORDING, RECORDING]);
});

test('Transcribe a file keeps Choose file… in the drop zone and shows the result', async ({ page }) => {
  await openTool(page, 'voice_transcription', true);
  await page.locator('#audio-panel-tabs [role="tab"]', { hasText: 'Transcribe a file' }).click();
  await expect(page.locator('.ok-audio-drop #dictation-audio-file-button')).toHaveText('Choose file…');
  await expect(page.locator('#audio-file')).toContainText('WAV, MP3 or M4A');
  expect(await countedButtons(page)).toEqual([]);
  await page.locator('#dictation-audio-file-button').click();
  await expect(page.locator('#dictate-transcript')).toHaveValue(/ship on Thursday/);
  await expect(page.locator('#audio-result-new')).toHaveText('Transcribe another file');
  const history = await page.evaluate(() => JSON.parse(localStorage.getItem('officekit.dictation.history.v1')));
  expect(history[0].source).toBe('audio-file');
});

test('Speech Coach shows pace and filler tiles, a session list and a practice session button', async ({ page }) => {
  const sessions = Array.from({ length: 6 }, (_, index) => ({ id: `s${index}`, startedAt: `2026-12-0${index + 1}T09:00:00Z`, context: 'casual', focus: 'pace', recognizedWords: 200, fillerWords: 8 - index, paceWpm: 130 + index, speechSeconds: 60, durationSeconds: 90, pitchMedianHz: 120, dismissedPatterns: [], usefulPatterns: [], languagePatterns: [] }));
  await openTool(page, 'speech_coach', { sessions });
  await page.evaluate(() => refreshSpeechCoachNotes());
  await expect(page.locator('#speech-coach-summary')).toBeVisible();
  await expect(page.locator('#speech-coach-pace-note')).toHaveText('In range (110–160)');
  await expect(page.locator('#speech-coach-filler-note')).toContainText('↓');
  await expect(page.locator('#speech-coach-trend-block')).toBeVisible();
  await page.locator('#speech-coach-practice').click();
  await expect(page.locator('#speech-coach-practice')).toHaveText('Stop practice session');
  expect(await page.evaluate(() => __calls.some(([command, args]) => command === 'quick_controls_set_tool' && args.tool === 'listenIn' && args.enabled === true))).toBe(true);
  await page.locator('#audio-panel-tabs [role="tab"]', { hasText: 'Sessions' }).click();
  await expect(page.locator('#speech-coach-sessions li')).toHaveCount(6);
  page.once('dialog', dialog => dialog.dismiss());
  await page.locator('#speech-coach-clear').click();
  expect(await page.evaluate(() => __calls.some(([command]) => command === 'speech_coach_clear_notes'))).toBe(false);
});
