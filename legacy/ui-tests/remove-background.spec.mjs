import { expect, test } from '@playwright/test';

// UI item 7: Remove background in the Screenshot editor. The Apple Vision work is native and is covered by
// the Swift logic tests and the Rust command tests; here a fake bridge stands in for it.

const API = `http://127.0.0.1:${process.env.OFFICEKIT_UI_TEST_API_PORT || '19873'}`;

async function start(page, context, { bridge }) {
  await page.addInitScript(() => { try { localStorage.setItem('officekit.favorites.seeded.v1', '1'); } catch { /* storage blocked */ } });
  if (bridge) {
    await page.addInitScript(config => {
      window.__rbg = { calls: [], subjects: config.subjects, failAnalyze: config.failAnalyze, available: config.available, whole: Boolean(config.whole) };
      const png = async (width, height, color) => {
        const canvas = document.createElement('canvas');
        canvas.width = width; canvas.height = height;
        const context2d = canvas.getContext('2d');
        context2d.fillStyle = color; context2d.fillRect(0, 0, width, height);
        const blob = await new Promise(resolve => canvas.toBlob(resolve, 'image/png'));
        let text = '';
        for (const value of new Uint8Array(await blob.arrayBuffer())) text += String.fromCharCode(value);
        return btoa(text);
      };
      window.__TAURI__ = { core: { invoke: async (command, args = {}) => {
        if (!command.startsWith('remove_background')) return null;
        window.__rbg.calls.push({ command, args: { ...args, image: args.image ? `base64:${args.image.length > 0}` : undefined } });
        if (command === 'remove_background_status') return window.__rbg.available ? { available: true, reason: null } : { available: false, reason: 'Needs macOS 14' };
        if (command === 'remove_background_analyze') {
          if (window.__rbg.failAnalyze) throw 'No subject found. Try an image with a clear person, animal or object.';
          // An 8 x 6 map: the left half is subject 1, the right half subject 2, with background on the top and bottom
          // rows. `whole` makes every cell subject 1, as Vision does with a UI screenshot.
          const labels = new Uint8Array(48).map((_, index) => {
            if (window.__rbg.whole) return 1;
            const row = Math.floor(index / 8);
            if (row === 0 || row === 5) return 0;
            return index % 8 < 4 ? 1 : 2;
          });
          let text = '';
          for (const value of labels) text += String.fromCharCode(value);
          return { subjects: window.__rbg.subjects, labelWidth: 8, labelHeight: 6, labels: btoa(text) };
        }
        return { image: await png(800, 600, args.background === 'none' ? 'rgba(0,0,0,0)' : args.background), width: 800, height: 600 };
      } } };
    }, bridge);
  }
  await context.route('**/*', async route => {
    const url = new URL(route.request().url());
    if (!url.pathname.startsWith('/api/')) return route.continue();
    const response = await route.fetch({ url: `${API}${url.pathname}${url.search}`, headers: { ...route.request().headers(), authorization: `Bearer ${process.env.OFFICEKIT_UI_TEST_TOKEN}` } });
    await route.fulfill({ response });
  });
  await page.goto('/');
  await page.waitForFunction(() => typeof switchTab === 'function');
  await page.evaluate(() => switchTab('screenshot'));
  await page.evaluate(async () => {
    const canvas = document.createElement('canvas');
    canvas.width = 800; canvas.height = 600;
    canvas.getContext('2d').fillRect(0, 0, 800, 600);
    const blob = await new Promise(resolve => canvas.toBlob(resolve, 'image/png'));
    const transfer = new DataTransfer();
    transfer.items.add(new File([blob], 'subject.png', { type: 'image/png' }));
    const input = document.getElementById('screenshot-file-input');
    input.files = transfer.files;
    input.dispatchEvent(new Event('change', { bubbles: true }));
  });
  await expect(page.locator('#screenshot-file-name')).toHaveText('subject.png');
}

const two = { subjects: [1, 2], failAnalyze: false, available: true };
const hint = page => page.locator('#screenshot-dock-hint');
const clickImage = (page, fx) => page.locator('#screenshot-canvas').boundingBox().then(box => page.mouse.click(box.x + box.width * fx, box.y + box.height * 0.5));
const sourceName = page => page.evaluate(() => officekitScreenshot.original.name);

test('Remove background sits just before Frame and Copy text at the end of the rail, 40 px, and greyed out with the reason when it cannot run', async ({ page, context }) => {
  await start(page, context, { bridge: { ...two, available: false } });
  const rail = await page.evaluate(() => [...document.querySelectorAll('#screenshot-toolbar > button, #screenshot-toolbar > details > summary')].map(node => node.id || node.getAttribute('aria-label')));
  expect(rail.slice(-3)).toEqual(['screenshot-tool-remove-bg', 'screenshot-tool-frame', 'screenshot-tool-copy-text']);
  const button = page.locator('#screenshot-tool-remove-bg');
  await expect(button).toBeDisabled();
  await expect(button).toHaveAttribute('data-tip', 'Remove background · Needs macOS 14');
  const box = await button.boundingBox();
  expect([Math.round(box.width), Math.round(box.height)]).toEqual([40, 40]);
});

test('without the desktop app the tool says so instead of failing', async ({ page, context }) => {
  await start(page, context, { bridge: null });
  await expect(page.locator('#screenshot-tool-remove-bg')).toBeDisabled();
  await expect(page.locator('#screenshot-tool-remove-bg')).toHaveAttribute('data-tip', /Needs the OfficeKit app/);
});

test('choosing it finds subjects at once; click keeps or drops one; the bar keeps to three counted buttons', async ({ page, context }) => {
  await start(page, context, { bridge: two });
  await expect(page.locator('#screenshot-tool-remove-bg')).toBeEnabled();
  await page.locator('#screenshot-tool-remove-bg').click();
  await expect(hint(page)).toHaveText('2 subjects found, 2 kept · click a subject to keep or drop it');
  await expect(page.locator('#screenshot-tool-remove-bg')).toHaveAttribute('aria-pressed', 'true');
  await expect(page.locator('#screenshot-strip-background')).toBeVisible();
  const calls = await page.evaluate(() => window.__rbg.calls.map(call => call.command));
  expect(calls).toContain('remove_background_analyze');
  // The dock shows one counted action while subjects are chosen: Copy and Save step aside.
  await expect(page.locator('#screenshot-rbg-apply')).toBeVisible();
  await expect(page.locator('#screenshot-copy-button')).toBeHidden();
  const counted = await page.evaluate(() => [...document.querySelectorAll('#screenshot-filebar summary.btn, #screenshot-action-dock button.btn, #screenshot-action-dock summary.btn')]
    .filter(node => node.getClientRects().length > 0 && !/\blink\b/.test(node.className) && !node.hasAttribute('aria-pressed') && !(node.closest('details') && !node.closest('summary'))).length);
  expect(counted).toBeLessThanOrEqual(3);

  await clickImage(page, 0.25);
  await expect(hint(page)).toHaveText('2 subjects found, 1 kept · click a subject to keep or drop it');
  await clickImage(page, 0.75);
  await expect(hint(page)).toHaveText('Keep at least one subject.');
  await clickImage(page, 0.25);
  await expect(hint(page)).toHaveText('2 subjects found, 2 kept · click a subject to keep or drop it');
});

test('Remove background replaces the image as one undoable step; None, White or a colour is sent to the native side', async ({ page, context }) => {
  await start(page, context, { bridge: two });
  await page.locator('#screenshot-tool-remove-bg').click();
  await expect(hint(page)).toContainText('2 subjects found');
  await clickImage(page, 0.25);
  await page.locator('[data-rbg-fill="#FFFFFF"]').click();
  await expect(page.locator('[data-rbg-fill="#FFFFFF"]')).toHaveAttribute('aria-pressed', 'true');
  await page.locator('#screenshot-rbg-apply').click();
  await expect.poll(() => sourceName(page)).toBe('subject-cutout.png');
  const apply = await page.evaluate(() => window.__rbg.calls.find(call => call.command === 'remove_background_apply').args);
  expect(apply.keep).toEqual([2]);
  expect(apply.background).toBe('#FFFFFF');
  expect(await page.evaluate(() => ({ undo: officekitScreenshot.undo.length, redo: officekitScreenshot.redo.length, marks: officekitScreenshot.operations.length }))).toEqual({ undo: 1, redo: 0, marks: 0 });
  await expect(page.locator('#screenshot-tool-remove-bg')).toHaveAttribute('aria-pressed', 'false');
  await expect(page.locator('#screenshot-copy-button')).toBeVisible();

  await page.locator('#screenshot-undo-button').click();
  await expect.poll(() => sourceName(page)).toBe('subject.png');
  await page.locator('#screenshot-redo-button').click();
  await expect.poll(() => sourceName(page)).toBe('subject-cutout.png');
});

test('a custom colour and the transparent default are validated before they leave the page', async ({ page, context }) => {
  await start(page, context, { bridge: two });
  await page.locator('#screenshot-tool-remove-bg').click();
  await expect(hint(page)).toContainText('2 subjects found');
  await page.locator('[data-rbg-fill="custom"]').click();
  await page.locator('#screenshot-rbg-colour').fill('#1f6feb');
  await page.locator('#screenshot-rbg-apply').click();
  await expect.poll(() => sourceName(page)).toBe('subject-cutout.png');
  const apply = await page.evaluate(() => window.__rbg.calls.find(call => call.command === 'remove_background_apply').args);
  expect(apply.background).toBe('#1F6FEB');
  expect(apply.keep).toEqual([1, 2]);
});

test('no subject says so in plain words and leaves the image and the tool as they were', async ({ page, context }) => {
  await start(page, context, { bridge: { ...two, failAnalyze: true } });
  await page.locator('#screenshot-tool-remove-bg').click();
  await expect(hint(page)).toContainText('No subject found');
  await expect(page.locator('#screenshot-tool-remove-bg')).toHaveAttribute('aria-pressed', 'false');
  expect(await sourceName(page)).toBe('subject.png');
  expect(await page.evaluate(() => officekitScreenshot.undo.length)).toBe(0);
});

test('a single subject needs no choosing; Shift+R starts it and Esc cancels', async ({ page, context }) => {
  await start(page, context, { bridge: { ...two, subjects: [1] } });
  await page.keyboard.press('Shift+R');
  await expect(hint(page)).toHaveText('1 subject found · Remove background keeps it');
  await page.keyboard.press('Escape');
  await expect(page.locator('#screenshot-tool-remove-bg')).toHaveAttribute('aria-pressed', 'false');
  await expect(page.locator('#screenshot-copy-button')).toBeVisible();
  expect(await sourceName(page)).toBe('subject.png');
});

test('a subject that covers the whole image is a screenshot: nothing is cut, and Crop opens with Panel on', async ({ page, context }) => {
  // Owner report 2026-12-13: Remove background on a tweet screenshot kept the whole page with ragged edges.
  await start(page, context, { bridge: { subjects: [1], failAnalyze: false, available: true, whole: true } });
  await page.locator('#screenshot-tool-remove-bg').click();
  await expect(hint(page)).toHaveText('This looks like a screenshot, not a photo · Panel is on: click the card or window to keep');
  await expect(page.locator('#screenshot-tool-remove-bg')).toHaveAttribute('aria-pressed', 'false');
  await expect(page.locator('#screenshot-strip-background')).toBeHidden();
  await expect(page.locator('#screenshot-strip-crop')).toBeVisible();
  await expect(page.locator('#screenshot-crop-panel')).toHaveAttribute('aria-pressed', 'true');
  await expect(page.locator('#screenshot-crop-panel-hint')).toBeVisible();
  const calls = await page.evaluate(() => window.__rbg.calls.map(call => call.command));
  expect(calls).not.toContain('remove_background_apply');
  expect(await sourceName(page)).toBe('subject.png');
});
