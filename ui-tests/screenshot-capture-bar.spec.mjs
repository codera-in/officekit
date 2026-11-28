import { expect, test } from '@playwright/test';

const SETTINGS = {
  version: 1,
  enabled: true,
  sources: { shortcut: true, folder: true, clipboard: false },
  autoAction: { kind: 'convert', format: 'webp' },
  closeAfterSeconds: 6,
  keepOriginalsDays: 7,
  corner: 'bottom-right',
  trimCopiedText: false,
};

const PIPELINES = [
  { id: 'pipe-web', name: 'Web sizes', media: 'image', operations: [], outputNameTemplate: null, state: 'paused' },
  { id: 'pipe-video', name: 'Video cut', media: 'video', operations: [], outputNameTemplate: null, state: 'paused' },
];

// Mocks the three capture bar commands. The page's own calls are recorded in window.__calls; a save can be made to fail.
async function mockTauri(page, { settings = SETTINGS, folder = '/Users/tester/Desktop', failSave = false } = {}) {
  await page.addInitScript(config => {
    const state = { settings: config.settings, failSave: config.failSave };
    window.__calls = [];
    window.__state = state;
    const merge = (current, update) => {
      const next = JSON.parse(JSON.stringify(current));
      for (const [field, value] of Object.entries(update)) {
        if (field === 'sources') next.sources = { ...next.sources, ...value };
        else next[field] = value;
      }
      return next;
    };
    window.__TAURI__ = { core: { invoke: async (command, args = {}) => {
      window.__calls.push({ command, args });
      switch (command) {
        case 'capture_bar_settings': return JSON.parse(JSON.stringify(state.settings));
        case 'capture_bar_screenshot_folder': return { displayPath: config.folder };
        case 'capture_bar_settings_save':
          if (state.failSave) throw 'Could not save this. Nothing was changed.';
          state.settings = merge(state.settings, args.update);
          return JSON.parse(JSON.stringify(state.settings));
        default: return null;
      }
    } } };
  }, { settings, folder, failSave });
}

async function openScreenshot(page, pipelines = PIPELINES) {
  await page.route('**/api/**', route => {
    const url = new URL(route.request().url());
    if (url.pathname === '/api/media-pipelines') return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(pipelines) });
    return route.continue({
      url: `http://127.0.0.1:19873${url.pathname}${url.search}`,
      headers: { ...route.request().headers(), authorization: `Bearer ${process.env.OFFICEKIT_UI_TEST_TOKEN}` },
    });
  });
  await page.goto('/');
  await page.evaluate(() => switchTab('screenshot'));
}

const section = page => page.locator('#screenshot-capture-bar-settings');
const saveCalls = page => page.evaluate(() => window.__calls.filter(call => call.command === 'capture_bar_settings_save').map(call => call.args));

// AGENTS.md button limit: a counted button is a `.btn` element. Corner options are segmented toggles (aria-pressed) and are not counted.
async function countedButtons(scope) {
  const buttons = await scope.locator('button, [role="button"]').evaluateAll(nodes => nodes.map(node => ({
    btn: node.classList.contains('btn'),
    pressed: node.hasAttribute('aria-pressed'),
  })));
  return buttons.filter(button => button.btn || !button.pressed).length;
}

test('the Capture bar section renders its nine rows with the saved values', async ({ page }) => {
  await mockTauri(page);
  await openScreenshot(page);
  await expect(section(page)).toBeVisible();
  await expect(section(page).getByRole('heading', { name: 'Capture bar' })).toBeVisible();
  await expect(section(page).locator('[data-cb-row]')).toHaveCount(9);
  await expect(section(page).getByRole('checkbox', { name: 'Show the capture bar' })).toBeChecked();
  await expect(section(page).getByRole('checkbox', { name: 'OfficeKit capture shortcut' })).toBeChecked();
  await expect(section(page).getByRole('checkbox', { name: 'macOS screenshots (⌘⇧3 / 4 / 5)' })).toBeChecked();
  await expect(section(page).getByRole('checkbox', { name: 'Images copied to the clipboard' })).not.toBeChecked();
  await expect(section(page).getByRole('checkbox', { name: 'Trim copied text' })).not.toBeChecked();
  await expect(section(page).getByRole('combobox', { name: 'Auto-compress' })).toHaveValue('convert:webp');
  await expect(section(page).getByRole('combobox', { name: 'Close the preview after' })).toHaveValue('6');
  await expect(section(page).getByRole('combobox', { name: 'Keep originals' })).toHaveValue('7');
  await expect(section(page).getByRole('button', { name: 'Bottom right' })).toHaveAttribute('aria-pressed', 'true');
  await expect(section(page).getByRole('button', { name: 'Top left' })).toHaveAttribute('aria-pressed', 'false');
  await expect(section(page).getByText('Removes spaces, tabs and blank lines from the start and end of text you copy. Spaces inside the text are kept.')).toBeVisible();
});

test('auto-compress lists the image pipelines only and keeps the fixed choices', async ({ page }) => {
  await mockTauri(page);
  await openScreenshot(page);
  const options = await section(page).getByRole('combobox', { name: 'Auto-compress' }).locator('option').allTextContents();
  expect(options).toEqual([
    'Compress, keep format',
    'Compress and convert to JPEG',
    'Compress and convert to WebP',
    'Compress and convert to AVIF',
    'Compress and convert to PNG',
    'Compress and convert to HEIC',
    'Run pipeline: Web sizes',
    'Off — just show the preview',
  ]);
});

test('the macOS screenshot help names the folder the native side returns', async ({ page }) => {
  await mockTauri(page, { folder: '/Users/tester/Pictures/Shots' });
  await openScreenshot(page);
  await expect(section(page).locator('#cb-folder-help')).toHaveText('Watches /Users/tester/Pictures/Shots (from Screenshot.app › Options › Save to)');
});

test('toggling macOS screenshots saves only that field', async ({ page }) => {
  await mockTauri(page, { settings: { ...SETTINGS, sources: { ...SETTINGS.sources, folder: false } } });
  await openScreenshot(page);
  await section(page).getByRole('checkbox', { name: 'macOS screenshots (⌘⇧3 / 4 / 5)' }).check();
  await expect(section(page).getByRole('checkbox', { name: 'macOS screenshots (⌘⇧3 / 4 / 5)' })).toBeChecked();
  expect(await saveCalls(page)).toEqual([{ update: { sources: { folder: true } } }]);
});

test('choosing Never until dismissed saves closeAfterSeconds 0', async ({ page }) => {
  await mockTauri(page);
  await openScreenshot(page);
  await section(page).getByRole('combobox', { name: 'Close the preview after' }).selectOption({ label: 'Never — until dismissed' });
  await expect(section(page).getByRole('combobox', { name: 'Close the preview after' })).toHaveValue('0');
  expect(await saveCalls(page)).toEqual([{ update: { closeAfterSeconds: 0 } }]);
});

test('choosing a corner saves the corner and presses that option', async ({ page }) => {
  await mockTauri(page);
  await openScreenshot(page);
  await section(page).getByRole('button', { name: 'Top left' }).click();
  await expect(section(page).getByRole('button', { name: 'Top left' })).toHaveAttribute('aria-pressed', 'true');
  await expect(section(page).getByRole('button', { name: 'Bottom right' })).toHaveAttribute('aria-pressed', 'false');
  expect(await saveCalls(page)).toEqual([{ update: { corner: 'top-left' } }]);
});

test('turning the bar off disables the other rows but not the master switch', async ({ page }) => {
  await mockTauri(page, { settings: { ...SETTINGS, enabled: false } });
  await openScreenshot(page);
  await expect(section(page).getByRole('checkbox', { name: 'Show the capture bar' })).toBeEnabled();
  await expect(section(page).getByRole('checkbox', { name: 'OfficeKit capture shortcut' })).toBeDisabled();
  await expect(section(page).getByRole('checkbox', { name: 'macOS screenshots (⌘⇧3 / 4 / 5)' })).toBeDisabled();
  await expect(section(page).getByRole('checkbox', { name: 'Images copied to the clipboard' })).toBeDisabled();
  await expect(section(page).getByRole('checkbox', { name: 'Trim copied text' })).toBeDisabled();
  await expect(section(page).getByRole('combobox', { name: 'Auto-compress' })).toBeDisabled();
  await expect(section(page).getByRole('combobox', { name: 'Close the preview after' })).toBeDisabled();
  await expect(section(page).getByRole('combobox', { name: 'Keep originals' })).toBeDisabled();
  await expect(section(page).getByRole('button', { name: 'Top left' })).toBeDisabled();
});

test('a failed save puts the control back and shows the error under the section', async ({ page }) => {
  await mockTauri(page, { failSave: true });
  await openScreenshot(page);
  const clipboard = section(page).getByRole('checkbox', { name: 'Images copied to the clipboard' });
  // A click, not check(): check() waits for the box to stay checked, and the failed save puts it straight back.
  await clipboard.click();
  await expect(clipboard).not.toBeChecked();
  await expect(section(page).locator('#screenshot-capture-bar-status')).toContainText('Could not save this. Nothing was changed.');
  expect(await saveCalls(page)).toEqual([{ update: { sources: { clipboard: true } } }]);
});

test('the section adds no counted buttons', async ({ page }) => {
  await mockTauri(page);
  await openScreenshot(page);
  await expect(section(page)).toBeVisible();
  await expect(section(page).locator('.btn')).toHaveCount(0);
  expect(await countedButtons(section(page))).toBe(0);
  // The four corner options are segmented toggles, so they are the only buttons in the section.
  await expect(section(page).getByRole('button')).toHaveCount(4);
});

test('the section is hidden when there is no native app', async ({ page }) => {
  await openScreenshot(page);
  await expect(section(page)).toBeHidden();
});
