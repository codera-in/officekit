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

/* ── Gap 7: Clipboard & Snippets Studio › Dictation lists the saved transcripts, searches them and keeps them read-only ── */
const store = route => { const p = new URL(route.request().url()).pathname.replace('/api/clipboard', '');
  return route.fulfill({ json: p === '/history' ? { clips: [{ id: 'c1', content_type: 'text', text_content: 'a copied line', source_app: 'Notes', created_at: Date.now() / 1000 - 60, pinned: 0 }], total: 1 }
    : p === '/folders' ? { folders: [{ id: 'default', name: 'General' }] } : { snippets: [{ id: 's1', title: 'Greeting', content: 'Hi there', folder_id: 'default', trigger_key: ';hi', shortcut_number: null }] } }); };
const rows = page => page.locator('#pg-clist .pg-crow');
const insp = page => page.locator('#pg-insp');
const copied = page => page.evaluate(() => window.__calls.filter(x => x.command === 'result_copy_text').map(x => x.args.text));

test('the Dictation tab lists the saved transcripts, searches them and shows the chosen one read-only', async ({ page }) => {
  const history = [said('h1', 'Hey I used a service called Biswok'), said('h2', 'This should be a compact view\nwith a second line', 'meeting'), said('h4', '<b>bold</b> & "quoted"', 'audio-file')];
  const searches = [];
  const problems = await startSettings(page, { native: NATIVE, storage: { [HISTORY]: JSON.stringify(history) },
    api: { '/api/clipboard/**': route => { const u = new URL(route.request().url()); if (u.pathname.endsWith('/history')) searches.push(u.searchParams.get('search') || ''); return store(route); } } });
  await goTool(page, 'clipboard_manager');
  await expect(rows(page)).toContainText(['a copied line']);
  const counted = await buttonCount(page);
  await page.locator('#v-tool .ttabs [role="tab"]', { hasText: 'Dictation' }).click();
  // The transcripts of this Mac's history, in the order History has them (an entry with no words is left out: tests/app-gaps-dictation.test.mjs).
  await expect(rows(page)).toHaveCount(3);
  await expect(rows(page).locator('b')).toHaveText(['Hey I used a service called Biswok', 'This should be a compact view', '<b>bold</b> & "quoted"']);
  await expect(rows(page).nth(0)).toContainText('push-to-talk');
  await expect(rows(page).nth(1)).toContainText('meeting');
  await expect(rows(page).nth(2)).toContainText('audio file');
  await expect(page.locator('#pg-clist')).not.toContainText('a copied line');
  await expect(page.locator('#pg-clist b b')).toHaveCount(0);
  await expect(page.locator('#pg-clist .row-act')).toHaveCount(0);
  await expect(page.locator('#pg-cq')).toHaveAttribute('placeholder', 'Search dictation');
  // The first is chosen: read-only, with no Delete, Pin, Save as Snippet or Transform.
  await expect(insp(page).locator('h3')).toHaveText('Dictation');
  await expect(insp(page).locator('.pg-ita')).toHaveValue('Hey I used a service called Biswok');
  await expect(insp(page).locator('.pg-ita')).toHaveJSProperty('readOnly', true);
  await expect(insp(page).locator('#pg-istats')).toHaveText('34 chars · 7 words · 1 line');
  await expect(insp(page).locator('[data-pgcdel], [data-pgpin], [data-pgsas], [data-pgtf], [data-pgtpl]')).toHaveCount(0);
  await rows(page).nth(1).click();
  await expect(insp(page).locator('.pg-ita')).toHaveValue('This should be a compact view\nwith a second line');
  await expect(rows(page).nth(1)).toHaveAttribute('aria-selected', 'true');
  // Copy and Paste are the bar's two buttons, as on the other tabs; Backspace removes nothing here.
  expect(await buttonCount(page)).toBe(counted);
  await page.locator('#abar .btn:visible', { hasText: 'Copy' }).click();
  await expect.poll(() => copied(page)).toEqual(['This should be a compact view\nwith a second line']);
  await rows(page).nth(1).press('Backspace');
  await expect(rows(page)).toHaveCount(3);
  expect(await page.evaluate(key => JSON.parse(localStorage.getItem(key)).length, HISTORY)).toBe(3);
  // The search box filters the transcripts, whatever the case, and is not sent to the clipboard store.
  const before = searches.length;
  await page.locator('#pg-cq').fill('COMPACT');
  await expect(rows(page)).toHaveCount(1);
  await expect(page.locator('#pg-clist')).not.toContainText('Biswok');
  await expect(insp(page).locator('.pg-ita')).toHaveValue('This should be a compact view\nwith a second line');
  await page.locator('#pg-cq').fill('nothing says this');
  await expect(page.locator('#pg-clist')).toHaveText('No dictation transcripts found');
  await expect(insp(page)).toContainText('Select an item to preview');
  await expect(page.locator('#abar .btn:visible', { hasText: 'Copy' })).toBeDisabled();
  expect(searches.slice(before).filter(Boolean)).toEqual([]);
  // Back on History the clips are there again.
  await page.locator('#pg-cq').fill('');
  await page.locator('#v-tool .ttabs [role="tab"]', { hasText: 'History' }).click();
  await expect(rows(page)).toContainText(['a copied line']);
  await expect(page.locator('#pg-clist')).not.toContainText('Biswok');
  expect(problems).toEqual([]);
});

test('with no transcripts the Dictation tab says how they get there', async ({ page }) => {
  await startSettings(page, { native: NATIVE, api: { '/api/clipboard/**': store } });
  await goTool(page, 'clipboard_manager');
  await page.locator('#v-tool .ttabs [role="tab"]', { hasText: 'Dictation' }).click();
  await expect(page.locator('#pg-clist')).toHaveText('No dictation transcripts yet. Dictate with your shortcut and they appear here.');
  await expect(insp(page)).toContainText('Select an item to preview');
});
