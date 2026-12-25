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
