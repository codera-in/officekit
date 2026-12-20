import { test, expect } from '@playwright/test';

// Side windows in the prototype's look (plan 2026-12-20-redesign-phase-h-side-windows, H3–H5). Each window is its own
// page; the shell is stubbed, so these check the page: what it shows for each native state, what it sends back, the
// prototype's look and the button limit (AGENTS.md).

const counted = page => page.locator('button:visible').evaluateAll(nodes => nodes.filter(node => !node.matches('.pox, .link, [role=menuitem], [role=tab], .row-act')).length);

async function meetingCard(page, card) {
  await page.addInitScript(initial => {
    window.__card = initial;
    window.__calls = [];
    window.__TAURI__ = { core: { invoke: async (command, args) => {
      if (command === 'meeting_result_get') return window.__card;
      if (command === 'meeting_result_action') { window.__calls.push(args); return null; }
      throw new Error(`Unexpected command: ${command}`);
    } } };
  }, card);
  await page.setViewportSize({ width: 380, height: 240 });
  await page.goto('/assets/meeting-result.html');
}

test('the meeting card shows each step of 1.0.190 in the prototype card and sends its presses back', async ({ page }) => {
  await meetingCard(page, { id: 'm1', step: 'finishing', title: 'Team sync', minutes: 24 });
  const card = page.locator('.pomeetcard');
  await expect(card).toBeVisible();
  await expect(page.locator('#meeting-result-title')).toHaveText('Team sync');
  await expect(page.locator('#meeting-result-meta')).toHaveText('Recording stopped · 24 min');
  await expect(page.locator('.pmsteps li')).toHaveText(['Recording saved', 'Finishing the transcript', 'Writing the notes']);
  await expect(page.locator('.pmsteps li[data-state=done] svg.i')).toHaveCount(1);
  await expect(page.locator('.pmsteps li[data-state=now] .pospin')).toHaveCount(1);
  await expect(page.locator('.pmsteps li[data-state=todo] .pmtodo')).toHaveCount(1);
  await expect(page.locator('#meeting-result-note')).toHaveText('You can close this; OfficeKit keeps going and saves the notes.');
  expect(await counted(page)).toBe(0);

  await page.evaluate(() => { window.__card = { id: 'm1', step: 'saved', title: 'Team sync', minutes: 24, actionItems: 2, coachingTips: 3, summary: 'The Q4 board pack is final.' }; });
  await expect(page.locator('#meeting-result-title')).toHaveText('Team sync notes saved');
  await expect(page.locator('#meeting-result-meta')).toHaveText('24 min · 2 action items · Saved meetings · 3 coaching tips');
  await expect(page.locator('#meeting-result-summary')).toHaveText('Summary: The Q4 board pack is final.');
  await expect(page.locator('#meeting-result-icon svg.i')).toHaveCount(1);
  await expect(page.getByRole('button', { name: 'Open notes' })).toHaveClass(/\bprimary\b/);
  expect(await counted(page)).toBe(2);
  await page.getByRole('button', { name: 'Copy notes' }).click();
  await expect(page.getByRole('button', { name: 'Copied' })).toBeVisible();
  await page.locator('#meeting-result-coaching').click();
  await page.getByRole('button', { name: 'Open notes' }).click();
  await page.locator('#meeting-result-dismiss').click();
  await page.keyboard.press('Escape');
  await expect.poll(() => page.evaluate(() => window.__calls.map(call => call.action))).toEqual(['copy', 'open-coaching', 'open-notes', 'close', 'close']);
  expect(await page.evaluate(() => window.__calls.every(call => call.id === 'm1'))).toBe(true);
});

test('the meeting card reports no speech and failed notes, and fits its 380 x 240 window', async ({ page }) => {
  await meetingCard(page, { id: 'm2', step: 'failed', title: 'Standup', minutes: 3, note: 'could not finish' });
  await expect(page.locator('#meeting-result-title')).toHaveText("The notes weren't made");
  await expect(page.locator('.pmsteps li[data-state=failed]')).toContainText(['Writing the notes', 'could not finish'].join(''));
  await expect(page.locator('.pmsteps li[data-state=failed] svg.i')).toHaveCount(1);
  await expect(page.getByRole('button', { name: 'Open transcript' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Try again' })).toBeVisible();
  expect(await counted(page)).toBe(2);
  const box = await page.locator('.pomeetcard').boundingBox();
  expect(box.x).toBeGreaterThanOrEqual(0);
  expect(box.y + box.height).toBeLessThanOrEqual(240);
  expect(box.x + box.width).toBeLessThanOrEqual(380);
  const scrolls = await page.locator('.pmb').evaluate(node => node.scrollHeight - node.clientHeight);
  expect(scrolls).toBeLessThanOrEqual(0);

  await page.evaluate(() => { window.__card = { id: 'm2', step: 'empty', title: 'Standup', minutes: 3 }; });
  await expect(page.locator('#meeting-result-title')).toHaveText('No speech was heard');
  await expect(page.locator('#meeting-result-icon')).toHaveAttribute('data-icon', 'bad');
  await expect(page.getByRole('button', { name: 'Open Meeting recorder' })).toBeVisible();
  expect(await counted(page)).toBe(1);
  const look = await page.evaluate(() => ({ font: getComputedStyle(document.body).fontFamily, radius: getComputedStyle(document.querySelector('.pomeetcard')).borderTopLeftRadius }));
  expect(look.font).toMatch(/^"?Instrument Sans/);
  expect(look.radius).toBe('16px');
});
