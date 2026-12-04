import { expect, test } from '@playwright/test';

async function openMeeting(page) {
  await page.context().route('**/*', async route => {
    const url = new URL(route.request().url());
    if (!url.pathname.startsWith('/api/')) return route.continue();
    return route.continue({
      url: `http://127.0.0.1:${process.env.OFFICEKIT_UI_TEST_API_PORT || '19873'}${url.pathname}${url.search}`,
      headers: { ...route.request().headers(), authorization: `Bearer ${process.env.OFFICEKIT_UI_TEST_TOKEN}` },
    });
  });
  await page.goto('/');
  await page.evaluate(() => { switchTab('dictate'); setAudioToolView('meeting'); });
  await expect(page.locator('#audio-tool-title')).toHaveText('Meeting Notes');
}

const countedButtons = page => page.evaluate(() => {
  const visible = element => element.checkVisibility({ checkVisibilityCSS: true, checkOpacity: true }) && !element.closest('dialog:not([open]), .modal:not(.modal-open)');
  const uncounted = element => element.matches('.ok-text-link, [role="tab"], [aria-pressed], .ok-segment, .ok-row-action');
  return [...document.querySelectorAll('#tab-dictate button, #officekit-tool-actions button')]
    .filter(button => visible(button) && !uncounted(button)).map(button => button.textContent.trim());
});

test('Meeting Notes opens on Record with the two sources side by side and one Start button', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  await openMeeting(page);
  await expect(page.locator('#audio-panel-tabs [role="tab"][aria-selected="true"]')).toHaveText('Record');
  const shape = await page.evaluate(() => {
    const rect = element => element.getBoundingClientRect();
    const [both, micOnly] = [...document.querySelectorAll('.ok-audio-opt')].map(rect);
    return { wide: rect(document.querySelector('.ok-audio-work')).width > 700, sideBySide: Math.abs(both.top - micOnly.top) < 2 && micOnly.left > both.right };
  });
  expect(shape).toEqual({ wide: true, sideBySide: true });
  await expect(page.locator('input[name="meeting-audio-source"][value="dual"]')).toBeChecked();
  expect(await countedButtons(page)).toEqual(['Start recording']);
  await expect(page.getByRole('button', { name: 'Generate meeting notes' })).toHaveCount(0);
});

test('Meeting Notes shows at most three buttons, even with notes made', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  await openMeeting(page);
  await page.evaluate(() => {
    document.getElementById('dictate-transcript').value = 'Morgan will send the proposal by Friday.';
    OfficeKitAudio.showResult({ view: 'meeting', from: 'file' });
    processMeetingNotes();
  });
  await expect(page.locator('#notes-result')).toBeVisible();
  const count = await countedButtons(page);
  expect(count, count.join(' | ')).toEqual(['Copy', 'Download .md']);
  await expect(page.locator('#audio-result-tabs [role="tab"]:visible')).toHaveText(['Notes', 'Transcript']);
  // Editing the transcript asks for the notes to be made again, as a link.
  await page.locator('#audio-result-tabs [role="tab"]', { hasText: 'Transcript' }).click();
  await page.locator('#dictate-transcript').fill('Morgan will send the proposal by Monday.');
  await page.locator('#audio-result-tabs [role="tab"]', { hasText: 'Notes' }).click();
  await expect(page.locator('#meeting-notes-empty-state')).toContainText('Make the notes again');
  await page.locator('#meeting-notes-remake').click();
  await expect(page.locator('#notes-result')).toBeVisible();
});
