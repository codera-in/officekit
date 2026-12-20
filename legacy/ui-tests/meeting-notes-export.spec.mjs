import fs from 'node:fs/promises';
import { expect, test } from '@playwright/test';

// Notes are made automatically when a recording or file is transcribed (approved 2026-12-04); this starts that flow
// from a transcript, as a stopped recording does.
async function makeNotes(page, transcript) {
  await page.evaluate(text => {
    document.getElementById('dictate-transcript').value = text;
    OfficeKitAudio.showResult({ view: 'meeting', from: 'file' });
    processMeetingNotes();
  }, transcript);
}

async function editTranscript(page, text) {
  await page.locator('#audio-result-tabs [role="tab"]', { hasText: 'Transcript' }).click();
  await page.locator('#dictate-transcript').fill(text);
}

test('meeting notes can be edited and downloaded as Markdown from the real API result', async ({ page }) => {
  await page.context().route('**/*', async route => {
    const url = new URL(route.request().url());
    if (url.origin !== `http://127.0.0.1:${process.env.OFFICEKIT_UI_TEST_UI_PORT || '19874'}`) return route.abort();
    if (!url.pathname.startsWith('/api/')) return route.continue();
    return route.continue({
      url: `http://127.0.0.1:${process.env.OFFICEKIT_UI_TEST_API_PORT || '19873'}${url.pathname}${url.search}`,
      headers: { ...route.request().headers(), authorization: `Bearer ${process.env.OFFICEKIT_UI_TEST_TOKEN}` },
    });
  });
  await page.goto('/');
  await page.evaluate(() => { switchTab('dictate'); setAudioToolView('meeting'); });

  await makeNotes(page, 'Morgan will send the proposal by Friday.');
  await expect(page.locator('#notes-result')).toBeVisible();

  const output = page.locator('#notes-markdown-output');
  await expect(output).toBeVisible();
  await expect(output).not.toHaveValue('');
  const editedNotes = '## Follow-up\n\n- Edited and ready for an AI chat\n';
  await output.fill(editedNotes);
  const downloadPromise = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Download .md' }).click();
  const download = await downloadPromise;
  expect(download.suggestedFilename()).toMatch(/^officekit-meeting-notes-\d{4}-\d{2}-\d{2}\.md$/);
  expect(await fs.readFile(await download.path(), 'utf8')).toBe(editedNotes);
});

test('editing the transcript invalidates previously generated notes until they are regenerated', async ({ page }) => {
  await page.context().route('**/*', async route => {
    const url = new URL(route.request().url());
    if (url.origin !== `http://127.0.0.1:${process.env.OFFICEKIT_UI_TEST_UI_PORT || '19874'}`) return route.abort();
    if (!url.pathname.startsWith('/api/')) return route.continue();
    return route.continue({
      url: `http://127.0.0.1:${process.env.OFFICEKIT_UI_TEST_API_PORT || '19873'}${url.pathname}${url.search}`,
      headers: { ...route.request().headers(), authorization: `Bearer ${process.env.OFFICEKIT_UI_TEST_TOKEN}` },
    });
  });
  await page.goto('/');
  await page.evaluate(() => { switchTab('dictate'); setAudioToolView('meeting'); });
  await makeNotes(page, 'The launch review starts on Tuesday.');
  await expect(page.locator('#notes-result')).toBeVisible();
  await editTranscript(page, 'The launch review moved to Wednesday.');
  await expect(page.locator('#notes-result')).toBeHidden();
});

test('a slow notes response cannot replace results after the transcript changes mid-request', async ({ page }) => {
  let noteRequestStarted;
  let allowNoteRequest;
  const started = new Promise(resolve => { noteRequestStarted = resolve; });
  const gate = new Promise(resolve => { allowNoteRequest = resolve; });
  await page.context().route('**/*', async route => {
    const url = new URL(route.request().url());
    if (url.origin !== `http://127.0.0.1:${process.env.OFFICEKIT_UI_TEST_UI_PORT || '19874'}`) return route.abort();
    if (!url.pathname.startsWith('/api/')) return route.continue();
    if (url.pathname === '/api/dictate/format-notes') {
      noteRequestStarted();
      await gate;
    }
    return route.continue({
      url: `http://127.0.0.1:${process.env.OFFICEKIT_UI_TEST_API_PORT || '19873'}${url.pathname}${url.search}`,
      headers: { ...route.request().headers(), authorization: `Bearer ${process.env.OFFICEKIT_UI_TEST_TOKEN}` },
    });
  });
  await page.goto('/');
  await page.evaluate(() => { switchTab('dictate'); setAudioToolView('meeting'); });
  await makeNotes(page, 'The old meeting date is Tuesday.');
  await started;
  await editTranscript(page, 'The new meeting date is Wednesday.');
  allowNoteRequest();
  await expect(page.locator('#notes-result')).toBeHidden();
  await expect(page.locator('#dictation-transcript-status')).toContainText('Make the notes again');
});

test('meeting notes save themselves, edits replace the saved copy, and they reopen after reload unchanged', async ({ page }) => {
  await page.context().route('**/*', async route => {
    const url = new URL(route.request().url());
    if (url.origin !== `http://127.0.0.1:${process.env.OFFICEKIT_UI_TEST_UI_PORT || '19874'}`) return route.abort();
    if (!url.pathname.startsWith('/api/')) return route.continue();
    return route.continue({
      url: `http://127.0.0.1:${process.env.OFFICEKIT_UI_TEST_API_PORT || '19873'}${url.pathname}${url.search}`,
      headers: { ...route.request().headers(), authorization: `Bearer ${process.env.OFFICEKIT_UI_TEST_TOKEN}` },
    });
  });
  await page.goto('/');
  await page.evaluate(() => { switchTab('dictate'); setAudioToolView('meeting'); });
  await makeNotes(page, 'Morgan will send the release checklist by Friday.');
  await expect(page.locator('#notes-result')).toBeVisible();
  await expect(page.locator('#audio-result-saved')).toHaveText('Saved to Saved meetings');
  await expect(page.getByRole('button', { name: 'Save to History' })).toHaveCount(0);

  const editedNotes = '## Reviewed notes\n\n- Morgan: send the release checklist Friday.\n\n## Full Transcript\nMorgan will send the release checklist by Friday.\n\n<script>must remain plain text</script>\n';
  await page.locator('#notes-markdown-output').fill(editedNotes);
  await expect.poll(() => page.evaluate(() => officekitRecordStore.read().state.savedResults.map(item => item.result.markdown))).toEqual([editedNotes]);
  await expect(page.locator('#audio-result-saved')).toHaveText('Saved to Saved meetings');

  const stored = await page.evaluate(() => JSON.parse(localStorage.getItem('officekit.records.v1')));
  expect(stored.savedResults).toHaveLength(1);
  expect(stored.savedResults[0]).toMatchObject({ kind: 'meeting-notes', toolId: 'dictate_stt', inputs: {}, result: { markdown: editedNotes } });
  expect(stored.savedResults[0].inputs).toEqual({});
  expect(Object.keys(stored.savedResults[0].result)).toEqual(['markdown']);
  expect(Object.keys(stored.savedResults[0])).not.toContain('transcript');
  expect(Object.keys(stored.savedResults[0])).not.toContain('audio');

  await page.reload();
  await page.evaluate(() => switchTab('history'));
  const savedArticle = page.locator('[data-saved-result]');
  await expect(savedArticle).toHaveCount(1);
  await savedArticle.getByRole('button', { name: 'Open notes' }).click();
  await expect(page.locator('#saved-result-detail-content pre')).toHaveText(editedNotes);
  await expect(page.getByRole('button', { name: 'Reuse inputs' })).toBeHidden();

  const downloadPromise = page.waitForEvent('download');
  await page.locator('#saved-result-detail-content .officekit-result-actions button').nth(1).click();
  const download = await downloadPromise;
  expect(download.suggestedFilename()).toMatch(/^officekit-meeting-notes-\d{4}-\d{2}-\d{2}\.md$/);
  expect(await fs.readFile(await download.path(), 'utf8')).toBe(editedNotes);
  await savedArticle.getByRole('button', { name: /Delete saved result Meeting notes/ }).click();
  await expect(page.locator('[data-saved-result]')).toHaveCount(0);
  expect(await page.evaluate(() => JSON.parse(localStorage.getItem('officekit.records.v1')).savedResults)).toHaveLength(0);
});
