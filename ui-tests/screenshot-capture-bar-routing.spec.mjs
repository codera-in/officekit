import { expect, test } from '@playwright/test';
import { routeAuthenticatedApi, waitForAppReady } from './authenticated-app.mjs';

// A 1x1 PNG, the smallest valid image the editor can decode.
const PNG_BASE64 = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==';

const SETTINGS = {
  version: 1,
  enabled: true,
  sources: { shortcut: true, folder: true, clipboard: false },
  autoAction: { kind: 'compress' },
  closeAfterSeconds: 6,
  keepOriginalsDays: 7,
  corner: 'bottom-right',
  trimCopiedText: false,
};

// Mocks the Tauri bridge: invoke calls are recorded in window.__calls, and event.listen keeps each handler in
// window.__listeners so a test can fire a native event at the page.
async function mockTauri(page, { owns = false } = {}) {
  await page.addInitScript(config => {
    window.__calls = [];
    window.__listeners = {};
    window.__clipboardReads = 0;
    // Any read of the native clipboard or the web clipboard is counted, and fails, so a loop that reads it shows up.
    const countRead = () => { window.__clipboardReads += 1; return Promise.reject(new Error('clipboard read blocked in test')); };
    if (navigator.clipboard) { navigator.clipboard.read = countRead; navigator.clipboard.readText = countRead; }
    window.__TAURI__ = {
      core: { invoke: async (command, args = {}) => {
        window.__calls.push({ command, args });
        switch (command) {
          case 'capture_bar_settings': return JSON.parse(JSON.stringify(config.settings));
          case 'capture_bar_screenshot_folder': return { displayPath: '/Users/tester/Desktop' };
          case 'capture_bar_owns_clipboard': return config.owns;
          case 'media_clipboard_revision': return 1;
          default: return null;
        }
      } },
      event: { listen: async (name, handler) => { window.__listeners[name] = handler; return () => {}; } },
      clipboardManager: new Proxy({}, { get: () => (...args) => { window.__clipboardReads += 1; return Promise.reject(new Error('native clipboard read blocked in test')); } }),
    };
  }, { settings: SETTINGS, owns });
}

async function fire(page, name, payload) {
  await page.waitForFunction(event => typeof window.__listeners[event] === 'function', name);
  await page.evaluate(([event, data]) => window.__listeners[event]({ payload: data }), [name, payload]);
}

async function openApp(page) {
  await routeAuthenticatedApi(page);
  await page.goto('/');
  await waitForAppReady(page);
}

test('a capture-bar edit opens the editor on the Screenshot tab with the image and Crop selected', async ({ page }) => {
  await mockTauri(page);
  await openApp(page);
  await fire(page, 'capture-bar-edit', { image: PNG_BASE64, name: 'capture.png', mime: 'image/png', tool: 'crop' });
  await expect(page.locator('#tab-screenshot')).toBeVisible();
  await expect(page.locator('#screenshot-file-name')).toHaveText('capture.png');
  await expect(page.locator('#screenshot-canvas')).toBeVisible();
  await expect(page.locator('#screenshot-tool-crop')).toHaveAttribute('aria-pressed', 'true');
});

test('in a build without the Screenshot tool, a capture-bar edit or settings event leaves the page as it is', async ({ page }) => {
  await mockTauri(page);
  await routeAuthenticatedApi(page);
  // Routes added later win: this build's release profile does not include the Screenshot tool.
  await page.route('**/api/release', route => route.fulfill({ json: { profile: 'private-beta', tool_ids: ['bank_statement'] } }));
  await page.goto('/');
  await waitForAppReady(page);
  await page.waitForFunction(() => officekitReleaseProfileState === 'ready');
  await fire(page, 'capture-bar-edit', { image: PNG_BASE64, name: 'capture.png', mime: 'image/png', tool: 'crop' });
  await fire(page, 'capture-bar-settings', null);
  await expect(page.locator('#tab-screenshot')).toBeHidden();
  await expect(page.locator('#screenshot-file-name')).not.toHaveText('capture.png');
  await expect(page.locator('#screenshot-canvas')).toBeHidden();
});

test('a capture-bar edit with a malformed image shows the error on the Screenshot tab', async ({ page }) => {
  await mockTauri(page);
  await openApp(page);
  await fire(page, 'capture-bar-edit', { image: '***not base64***', name: 'capture.png', mime: 'image/png', tool: 'crop' });
  await expect(page.locator('#tab-screenshot')).toBeVisible();
  // The browser's atob message: "The string contains invalid characters." (WebKit) or "not correctly encoded" (Chromium).
  await expect(page.locator('#screenshot-status')).toContainText(/invalid characters|correctly encoded/i);
  await expect(page.locator('#screenshot-canvas')).toBeHidden();
});

test('a capture-bar settings event opens the Screenshot tab with the capture bar section in view', async ({ page }) => {
  await mockTauri(page);
  await openApp(page);
  await expect(page.locator('#tab-screenshot')).toBeHidden();
  await fire(page, 'capture-bar-settings', null);
  await expect(page.locator('#tab-screenshot')).toBeVisible();
  const section = page.locator('#screenshot-capture-bar-settings');
  await expect(section).toBeVisible();
  await expect(section).toBeInViewport();
});

async function openMediaAutomations(page) {
  await openApp(page);
  await expect(page.locator('#tool-gallery-status')).not.toHaveText('Loading tools…');
  expect(await page.evaluate(() => selectSearchTool('media_toolkit'))).toBe(true);
  await page.locator('#media-toolkit-tab-automations').click();
  await expect(page.locator('#media-toolkit-clipboard-opt-in')).toBeVisible();
}

// Clears the recorded bridge calls, lets the 800 ms clipboard loop tick a few times, and returns the commands it made.
async function loopCommands(page) {
  await page.evaluate(() => { window.__calls.length = 0; window.__clipboardReads = 0; });
  await page.waitForTimeout(2000);
  return page.evaluate(() => ({ commands: window.__calls.map(call => call.command), reads: window.__clipboardReads }));
}

test('the media clipboard loop makes no clipboard read while the capture bar owns it, and says so', async ({ page }) => {
  await mockTauri(page, { owns: true });
  await openMediaAutomations(page);
  const toggle = page.locator('#media-toolkit-clipboard-opt-in');
  const note = page.locator('#media-toolkit-clipboard-capture-note');
  await toggle.check();
  await expect(note).toBeVisible();
  await expect(note).toHaveText('Copied images go to the capture bar');
  const { commands, reads } = await loopCommands(page);
  expect(commands).toContain('capture_bar_owns_clipboard');
  expect(commands).not.toContain('media_clipboard_revision');
  expect(reads).toBe(0);
  await expect(note).toBeVisible();
});

test('the media clipboard note is hidden when the capture bar does not own the clipboard', async ({ page }) => {
  await mockTauri(page, { owns: false });
  await openMediaAutomations(page);
  const toggle = page.locator('#media-toolkit-clipboard-opt-in');
  const note = page.locator('#media-toolkit-clipboard-capture-note');
  await toggle.check();
  const { commands } = await loopCommands(page);
  expect(commands).toContain('capture_bar_owns_clipboard');
  expect(commands).toContain('media_clipboard_revision');
  await expect(note).toBeHidden();
});
