import { expect, test } from '@playwright/test';
import { open, start, v } from './audio-shell.mjs';
import { buttonCount } from './catalogue-real.mjs';
import { goTool } from './go-tool.mjs';
import { openSettings, pane, startSettings, status } from './settings-stub.mjs';

// The gaps recorded in docs/parity/test-migration/browser-media-audio-dictation.md for Meeting Notes, Dictation and
// Clipboard & Snippets Studio, closed: what 1.0.190 did (legacy/ui-tests/audio-tools.spec.mjs,
// dictation-suggestions.spec.mjs and clipboard-snippets.spec.mjs, parked) holds in the new window.
const DRAFTS = 'officekit.meeting.own-notes.v1', HISTORY = 'officekit.dictation.history.v1';
const DAY = 86_400_000;
const drafts = page => page.evaluate(key => JSON.parse(localStorage.getItem(key) || '[]'), DRAFTS);

/* ── Gap 5: an own-notes draft older than seven days is deleted when Meeting Notes opens ── */
test('an expired own-notes draft is deleted, not hidden, as soon as Meeting Notes opens; the others stay', async ({ page }) => {
  const now = Date.now(), OTHER = '8d9f2c1e-52ab-4c3d-9e8f-0123456789ab';
  const kept = [{ at: now - 3_600_000, text: 'Of the other meeting', recording: OTHER }, { at: now - 6 * DAY, text: 'Six days old' }];
  await start(page, { storage: { [DRAFTS]: JSON.stringify([kept[0], { at: now - 8 * DAY, text: 'Expired' }, kept[1]]) } });
  // Another audio tool does not read the drafts.
  await open(page, 'Voice Transcription');
  expect((await drafts(page)).map(d => d.text)).toEqual(['Of the other meeting', 'Expired', 'Six days old']);
  await open(page, 'Meeting Notes');
  await expect.poll(async () => (await drafts(page)).map(d => d.text)).toEqual(['Of the other meeting', 'Six days old']);
  expect(await page.evaluate(key => localStorage.getItem(key), DRAFTS)).not.toContain('Expired');
  expect(await drafts(page)).toEqual(kept);
  // Nothing of it is shown, and the page is as it was.
  await expect(v(page)).not.toContainText('Expired');
  await expect(v(page).locator('.recbtn')).toHaveCount(1);
  expect(await buttonCount(page)).toBeLessThanOrEqual(3);
});

/* ── Gap 6: correcting a word in a transcript suggests it for the personal dictionary ── */
const granted = { permission: 'granted', message: 'Allowed', input_available: true };
const NATIVE = {
  dictation_model_status: { model_id: 'parakeet_v3', state: 'ready', message: 'Model ready.' },
  dictation_model_inventory: [{ model_id: 'parakeet_v3', model: 'Parakeet v3', state: 'ready', size_bytes: 1 }],
  dictation_microphone_permission: granted, dictation_accessibility_permission: granted,
  dictation_screen_recording_permission: { permission: 'denied' }, calendar_permission_status: { permission: 'undetermined' },
  dictation_hotkey_status: { key: 'right_option', state: 'disabled', custom_binding: null },
  speech_coach_status: { settings: { enabled: false, paused: false, context: 'casual', focus: 'pace', targetPaceMin: 110, targetPaceMax: 160, placement: 'bottom_left', overlayVisible: false } },
  raw_audio_status: { count: 0, bytes: 0 },
};
const said = (id, text, source = 'push-to-talk') => ({ id, text, source, createdAt: new Date().toISOString() });
const tool = page => page.locator('#v-tool');
const editor = page => tool(page).locator('[data-audedit]');
// A dictation goes into another app; it is edited here by opening it from Voice Transcription › History.
async function reopen(page, id, text) {
  await goTool(page, 'voice_transcription');
  await tool(page).getByRole('tab', { name: 'History' }).click();
  await tool(page).locator(`[data-audopen="${id}"]`).first().click();
  await expect(editor(page)).toHaveValue(text);
}
async function correct(page, text) {
  await editor(page).fill(text);
  await editor(page).blur();
}
const suggested = page => pane(page).locator('.srow.pitem:has([data-sk="dict.sugg"])');

test('correcting a dictated name offers it under "Suggested from your edits", and Add puts it in the dictionary', async ({ page }) => {
  const problems = await startSettings(page, { native: NATIVE, storage: { [HISTORY]: JSON.stringify([said('h1', 'Please email sedu about the report.')]) } });
  await openSettings(page, 'dictation');
  await expect(pane(page)).toContainText('0 of 256 terms');
  await expect(pane(page)).not.toContainText('Suggested from your edits');
  await reopen(page, 'h1', 'Please email sedu about the report.');
  await correct(page, 'Please email Sedhu about the report.');
  await openSettings(page, 'dictation');
  await expect(pane(page)).toContainText('Suggested from your edits · 1 suggestion');
  await expect(suggested(page)).toHaveCount(1);
  await expect(suggested(page).locator('b')).toHaveText('sedu → Sedhu');
  await suggested(page).locator('[data-v="add"]').click();
  await expect(pane(page)).not.toContainText('Suggested from your edits');
  await expect(pane(page)).toContainText('Often misheard as “sedu”');
  await expect(pane(page)).toContainText('1 of 256 terms');
  await expect(status(page)).toHaveText('Term saved on this Mac.');
  expect(problems).toEqual([]);
});

test('a dismissed suggestion stays dismissed, and an ordinary rewrite suggests nothing', async ({ page }) => {
  const history = [said('h1', 'We use office kit every day.'), said('h2', 'We use office kit every day too.'), said('h3', 'We ship on Friday afternoon.')];
  await startSettings(page, { native: NATIVE, storage: { [HISTORY]: JSON.stringify(history) } });
  await reopen(page, 'h1', 'We use office kit every day.');
  await correct(page, 'We use OfficeKit every day.');
  await openSettings(page, 'dictation');
  await expect(suggested(page).locator('b')).toHaveText(['office kit → OfficeKit']);
  await suggested(page).locator('[data-v="no"]').click();
  await expect(pane(page)).not.toContainText('Suggested from your edits');

  await reopen(page, 'h2', 'We use office kit every day too.');
  await correct(page, 'We use OfficeKit every day too.');
  await openSettings(page, 'dictation');
  await expect(pane(page)).toContainText('of 256 terms');
  await expect(pane(page)).not.toContainText('Suggested from your edits');

  await reopen(page, 'h3', 'We ship on Friday afternoon.');
  await correct(page, 'We deliver on Monday morning.');
  await openSettings(page, 'dictation');
  await expect(pane(page)).toContainText('of 256 terms');
  await expect(pane(page)).not.toContainText('Suggested from your edits');
});

test('nothing is suggested without an edit, a second correction in the same transcript is learned from the first, and a suggestion outlives a reload', async ({ page }) => {
  await startSettings(page, { native: NATIVE, storage: { [HISTORY]: JSON.stringify([said('h1', 'Ask sedu to review it with prea.')]) } });
  await reopen(page, 'h1', 'Ask sedu to review it with prea.');
  await editor(page).focus();
  await editor(page).blur();
  await openSettings(page, 'dictation');
  await expect(pane(page)).toContainText('of 256 terms');
  await expect(pane(page)).not.toContainText('Suggested from your edits');

  await reopen(page, 'h1', 'Ask sedu to review it with prea.');
  await correct(page, 'Ask Sedhu to review it with prea.');
  // The next correction is compared with the text as it was left, so the first is not suggested twice.
  await correct(page, 'Ask Sedhu to review it with Priya.');
  expect(await buttonCount(page)).toBeLessThanOrEqual(3);
  await openSettings(page, 'dictation');
  await expect(suggested(page).locator('b')).toHaveText(['prea → Priya', 'sedu → Sedhu']);
  await page.reload();
  await openSettings(page, 'dictation');
  await expect(suggested(page).locator('b')).toHaveText(['prea → Priya', 'sedu → Sedhu']);
});
