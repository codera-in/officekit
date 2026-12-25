import { expect, test } from '@playwright/test';
import { calls, fire, open, start, v } from './audio-shell.mjs';
import { buttonCount } from './catalogue-real.mjs';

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
