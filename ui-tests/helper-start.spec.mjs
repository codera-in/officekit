import { test, expect } from '@playwright/test';
import { routeAuthenticatedApi, waitForAppReady } from './authenticated-app.mjs';

// One tool per kind of status line (P-003: the words must fit at the narrowest window, which the compact project uses).
const TOOLS = [
  { tab: 'pdf', slot: '#pdf-workbench-status' },
  { tab: 'pii', slot: '#pii-status' },
  { tab: 'converter', slot: '#converter-status' },
  { tab: 'network', slot: '#network-status' },
];

test.beforeEach(async ({ page }) => {
  await routeAuthenticatedApi(page);
  await page.goto('/');
  await waitForAppReady(page);
  await expect(page.locator('#tool-gallery-status')).not.toHaveText('Loading tools…');
});

const visibleButtons = page => page.evaluate(() => {
  const section = [...document.querySelectorAll('section[id^="tab-"]')].find(node => !node.closest('[hidden],.hidden'));
  return [...new Set([...section.querySelectorAll('button.btn'), ...document.querySelectorAll('.ok-tool-action-source button')])]
    .filter(node => node.getClientRects().length > 0 && getComputedStyle(node).visibility !== 'hidden')
    .map(node => { const box = node.getBoundingClientRect(); return [node.id || node.textContent.trim(), Math.round(box.left), Math.round(box.width)]; });
});

for (const { tab, slot } of TOOLS) {
  test(`a waiting action in ${tab} says Initialising… in its own status line and moves nothing`, async ({ page }) => {
    await page.evaluate(name => switchTab(name), tab);
    await expect(page.locator(`#tab-${tab}`)).toBeVisible();
    const before = await visibleButtons(page);

    await page.evaluate(name => {
      officekitHelper.setState('starting');
      document.getElementById(`tab-${name}`).dispatchEvent(new MouseEvent('click', { bubbles: true }));
      window.waitingAnswer = officekitHelper.follow()(new Promise(resolve => { window.finishWaiting = resolve; }));
    }, tab);
    const line = page.locator(slot);
    await expect(line).toHaveText('Initialising…');
    await expect(line).toBeVisible();
    expect(await line.evaluate(node => node.scrollWidth <= node.clientWidth)).toBe(true);
    expect(await line.evaluate(node => getComputedStyle(node, '::before').borderTopWidth)).toBe('2px');
    await expect(page.locator('#ok-toast')).toHaveCount(0);

    const during = await visibleButtons(page);
    expect(during).toEqual(before);
    expect(await page.locator('.ok-tool-action-source:is(button):visible, .ok-tool-action-source button:visible').count()).toBeLessThanOrEqual(3);

    await page.evaluate(() => { officekitHelper.setState('ready'); window.finishWaiting({ status: 200 }); });
    await expect(line).not.toHaveText('Initialising…');
  });
}

test('a start that fails opens the error popup with the approved words, and the tool can be used again', async ({ page }) => {
  await page.evaluate(() => {
    switchTab('pdf');
    officekitHelper.setState('starting');
    document.getElementById('tab-pdf').dispatchEvent(new MouseEvent('click', { bubbles: true }));
    const answer = new Response(JSON.stringify({ error: { code: 'backend_unavailable' } }), { status: 503 });
    return officekitHelper.follow()(Promise.resolve(answer)).then(() => undefined);
  });
  const dialog = page.locator('#ok-error-dialog');
  await expect(dialog).toBeVisible();
  await expect(dialog.locator('#ok-error-text')).toHaveText('OfficeKit could not start this tool.');
  await expect(dialog.locator('#ok-error-recovery')).toHaveText('Nothing was changed and your files are still listed. Close this and press the action again.');
  await dialog.locator('#ok-error-close').click();
  await expect(dialog).toBeHidden();
  await expect(page.locator('#pdf-workbench-run')).toBeVisible();
});
