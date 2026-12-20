import { expect, test } from '@playwright/test';
import fs from 'node:fs/promises';
import path from 'node:path';

// SE-1 desktop path: Tauri takes file drags, so the highlight comes from Tauri's drag events and a drop arrives as a
// native file-intake selection. The Tauri bridge is stubbed here (listen records handlers, file_intake_pending returns
// whatever the test queues); the selections are real, created by the local API from files on disk.

const apiPort = process.env.OFFICEKIT_UI_TEST_API_PORT || '19873';
// A 1 × 1 PNG: enough for the editor to load a real image without a canvas in the test process.
const ONE_PIXEL_PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==', 'base64');

test.beforeEach(async ({ context }) => {
  await context.addInitScript(({ token, origin }) => {
    window.__tauriHandlers = {};
    window.__pendingIntake = [];
    window.__tauriEmit = (name, payload) => (window.__tauriHandlers[name] || []).forEach(handler => handler({ payload }));
    window.__TAURI__ = {
      core: {
        invoke: async (command) => {
          if (command === 'officekit_api_token') return token;
          if (command === 'officekit_api_origin') return origin;
          if (command === 'file_intake_pending') return window.__pendingIntake.splice(0);
          return null;
        },
      },
      event: {
        listen: async (name, handler) => {
          (window.__tauriHandlers[name] ||= []).push(handler);
          return () => {};
        },
      },
    };
  }, { token: process.env.OFFICEKIT_UI_TEST_TOKEN, origin: `http://127.0.0.1:${apiPort}` });
  await context.route('**/api/**', async (route) => {
    const url = new URL(route.request().url());
    await route.continue({
      url: `http://127.0.0.1:${apiPort}${url.pathname}${url.search}`,
      headers: { ...route.request().headers(), authorization: `Bearer ${process.env.OFFICEKIT_UI_TEST_TOKEN}`, origin: 'tauri://localhost' },
    });
  });
});

async function nativeSelection(page, filePath) {
  const response = await page.request.post(`http://127.0.0.1:${apiPort}/api/file-selections`, {
    headers: {
      Authorization: `Bearer ${process.env.OFFICEKIT_UI_TEST_TOKEN}`,
      'X-OfficeKit-Native-Grant': process.env.OFFICEKIT_UI_TEST_NATIVE_GRANT_TOKEN,
    },
    data: { paths: [filePath], access: 'read' },
  });
  expect(response.status()).toBe(201);
  // The Rust queue tags a drop with its source; the test stands in for that.
  return { ...(await response.json()), intakeSource: 'drop' };
}

async function openScreenshotTab(page) {
  await page.goto('/');
  await page.waitForFunction(() => window.__tauriHandlers['tauri://drag-enter']?.length > 0);
  await page.evaluate(() => switchTab('screenshot'));
  await expect(page.locator('#screenshot-source-actions')).toBeVisible();
}

test('a native drag of an image over the empty editor highlights the drop zone; a text drag does not; leaving clears it', async ({ page }) => {
  await openScreenshotTab(page);
  const zone = page.locator('#screenshot-source-actions');
  await page.evaluate(() => window.__tauriEmit('tauri://drag-enter', { paths: ['/Users/someone/Desktop/shot.png'], position: { x: 1, y: 1 } }));
  await expect(zone).toHaveAttribute('data-drop-active', 'true');
  await page.evaluate(() => window.__tauriEmit('tauri://drag-leave', {}));
  await expect(zone).not.toHaveAttribute('data-drop-active');
  await page.evaluate(() => window.__tauriEmit('tauri://drag-enter', { paths: ['/Users/someone/Desktop/notes.txt'], position: { x: 1, y: 1 } }));
  await expect(zone).not.toHaveAttribute('data-drop-active');
});

test('a native drop of one image on the empty editor opens it in the editor, not File intake (SE-1, PM-1)', async ({ page }) => {
  const imagePath = path.join(test.info().outputDir, 'native-drop.png');
  await fs.mkdir(path.dirname(imagePath), { recursive: true });
  await fs.writeFile(imagePath, ONE_PIXEL_PNG);
  await openScreenshotTab(page);
  const selection = await nativeSelection(page, imagePath);
  await page.evaluate(() => window.__tauriEmit('tauri://drag-enter', { paths: ['/x/native-drop.png'], position: { x: 1, y: 1 } }));
  await page.evaluate(value => { window.__pendingIntake = [value]; window.__tauriEmit('tauri://drag-drop', {}); window.__tauriEmit('officekit-file-intake', {}); }, selection);
  await expect(page.locator('#screenshot-canvas')).toBeVisible();
  await expect(page.locator('#screenshot-file-name')).toHaveText('native-drop.png');
  await expect(page.locator('#tab-file-intake')).toBeHidden();
  await expect(page.locator('#screenshot-source-actions')).not.toHaveAttribute('data-drop-active');
  // The selection DELETE is sent without awaiting it; let it finish so teardown never meets a request in flight.
  await page.waitForLoadState('networkidle');
  await page.unrouteAll({ behavior: 'ignoreErrors' });
});

test('a native drop of a non-image file still goes to File intake', async ({ page }) => {
  const textPath = path.join(test.info().outputDir, 'native-drop-notes.txt');
  await fs.mkdir(path.dirname(textPath), { recursive: true });
  await fs.writeFile(textPath, 'not an image\n');
  await openScreenshotTab(page);
  const selection = await nativeSelection(page, textPath);
  await page.evaluate(value => { window.__pendingIntake = [value]; window.__tauriEmit('officekit-file-intake', {}); }, selection);
  await expect(page.locator('#tab-file-intake')).toBeVisible();
  await expect(page.locator('#screenshot-canvas')).toBeHidden();
});
