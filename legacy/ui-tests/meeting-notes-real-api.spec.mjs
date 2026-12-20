import { expect, test } from '@playwright/test';

test('meeting notes keep unresolved decisions out of Key Decisions and show them as discussion/actions', async ({ page }) => {
  await page.route(`http://127.0.0.1:${process.env.OFFICEKIT_UI_TEST_UI_PORT || '19874'}/api/**`, route => {
    const url = new URL(route.request().url());
    return route.continue({
      url: `http://127.0.0.1:${process.env.OFFICEKIT_UI_TEST_API_PORT || '19873'}${url.pathname}${url.search}`,
      headers: { ...route.request().headers(), authorization: `Bearer ${process.env.OFFICEKIT_UI_TEST_TOKEN}` },
    });
  });
  await page.goto('/');
  await page.evaluate(() => switchTab('dictate'));
  await page.evaluate(() => setAudioToolView('meeting'));

  const transcript = [
    'We need a decision on pricing by Friday.',
    'The team must make a decision before launch.',
    'Decision is required by Friday.',
    'The team reached a decision to retain the current price.',
  ].join(' ');
  // Notes are made automatically from a finished transcript (approved 2026-12-04).
  await page.evaluate(text => {
    document.getElementById('dictate-transcript').value = text;
    OfficeKitAudio.showResult({ view: 'meeting', from: 'file' });
    processMeetingNotes();
  }, transcript);

  const notes = page.locator('#notes-markdown-output');
  await expect(page.locator('#notes-result')).toBeVisible();
  const markdown = await notes.inputValue();
  expect(markdown).toContain('- We need a decision on pricing by Friday');
  expect(markdown).toContain('- [ ] The team must make a decision before launch');
  expect(markdown).toContain('- Decision is required by Friday');
  expect(markdown).toContain('- **Decision:** The team reached a decision to retain the current price');
  expect(markdown).not.toContain('- **Decision:** We need a decision');
  expect(markdown).not.toContain('- **Decision:** The team must make a decision');
  expect(markdown).not.toContain('- **Decision:** Decision is required');

  // Delete (a link that asks first) replaces Clear transcript and notes.
  await expect(page.getByRole('button', { name: 'Clear transcript and notes' })).toHaveCount(0);
  page.once('dialog', dialog => dialog.accept());
  await page.locator('#audio-result-delete').click();
  await expect(page.locator('#dictate-transcript')).toHaveValue('');
  await expect(page.locator('#notes-result')).toBeHidden();
  await expect(page.locator('#audio-result')).toBeHidden();
  expect(await page.evaluate(() => officekitRecordStore.read().state.savedResults.length)).toBe(0);
});

test('Voice Transcription and Meeting Notes are separate tools with their own tabs', async ({ page }) => {
  await page.route(`http://127.0.0.1:${process.env.OFFICEKIT_UI_TEST_UI_PORT || '19874'}/api/**`, route => {
    const url = new URL(route.request().url());
    return route.continue({
      url: `http://127.0.0.1:${process.env.OFFICEKIT_UI_TEST_API_PORT || '19873'}${url.pathname}${url.search}`,
      headers: { ...route.request().headers(), authorization: `Bearer ${process.env.OFFICEKIT_UI_TEST_TOKEN}` },
    });
  });
  await page.goto('/');
  await page.evaluate(() => switchTab('dictate'));
  const title = page.locator('#audio-tool-title');
  const tabs = page.locator('#audio-panel-tabs [role="tab"]');
  await expect(title).toHaveText('Voice Transcription');
  await expect(tabs).toHaveText(['Record', 'Transcribe a file', 'History']);
  await expect(page.locator('#meeting-source')).toBeHidden();

  await page.evaluate(() => setAudioToolView('meeting'));
  await expect(title).toHaveText('Meeting Notes');
  await expect(tabs).toHaveText(['Record', 'Import a recording', 'Saved meetings']);
  await expect(page.locator('#meeting-source')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Generate meeting notes' })).toHaveCount(0);
  await tabs.filter({ hasText: 'Import a recording' }).click();
  await expect(tabs.filter({ hasText: 'Import a recording' })).toHaveAttribute('aria-selected', 'true');
  await expect(page.locator('#audio-file')).toBeVisible();
  await expect(page.locator('#audio-file-meeting-hint')).toBeHidden();

  await page.evaluate(() => setAudioToolView('voice'));
  await expect(title).toHaveText('Voice Transcription');
  await expect(tabs.filter({ hasText: 'Record' })).toHaveAttribute('aria-selected', 'true');
});
