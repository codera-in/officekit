import { expect, test } from '@playwright/test';

// The API port the run started the sidecar on (QA-7): the same variable screenshot-editor.spec.mjs reads.
const apiPort = process.env.OFFICEKIT_UI_TEST_API_PORT || '19873';

const SETTINGS = {
  version: 1,
  enabled: true,
  sources: { shortcut: true, folder: true, clipboard: false },
  autoAction: { kind: 'convert', format: 'webp' },
  closeAfterSeconds: 30,
  keepOriginalsDays: 7,
  corner: 'bottom-right',
  trimCopiedText: false,
  privacy: { maskStyle: 'partial', maskFaces: true, maskBarcodes: true, maskNew: false },
};

const WEB_PIPELINE_ID = '0b1c4f3e-8a2d-4c6b-9e7f-1a2b3c4d5e6f';
const MISSING_PIPELINE_ID = '9f8e7d6c-5b4a-4321-8fed-cba987654321';

const PIPELINES = [
  { id: WEB_PIPELINE_ID, name: 'Web sizes', media: 'image', operations: [], outputNameTemplate: null, state: 'paused' },
  { id: '5e4d3c2b-1a09-4f8e-9d7c-6b5a49382716', name: 'Video cut', media: 'video', operations: [], outputNameTemplate: null, state: 'paused' },
];

// Mocks the three capture bar commands. The page's own calls are recorded in window.__calls; a save can be made to fail,
// and the first read can be made to fail the way the native side does on non-macOS builds.
async function mockTauri(page, { settings = SETTINGS, folder = '/Users/tester/Desktop', failSave = false, failLoad = false } = {}) {
  await page.addInitScript(config => {
    const state = { settings: config.settings, failSave: config.failSave };
    window.__calls = [];
    window.__state = state;
    const merge = (current, update) => {
      const next = JSON.parse(JSON.stringify(current));
      for (const [field, value] of Object.entries(update)) {
        if (field === 'sources' || field === 'privacy') next[field] = { ...next[field], ...value };
        else next[field] = value;
      }
      return next;
    };
    window.__TAURI__ = { core: { invoke: async (command, args = {}) => {
      window.__calls.push({ command, args });
      switch (command) {
        case 'capture_bar_settings':
          if (config.failLoad) throw 'The capture bar is available on macOS';
          return JSON.parse(JSON.stringify(state.settings));
        case 'capture_bar_screenshot_folder': return { displayPath: config.folder };
        case 'capture_bar_settings_save':
          if (state.failSave) throw 'Could not save this. Nothing was changed.';
          state.settings = merge(state.settings, args.update);
          return JSON.parse(JSON.stringify(state.settings));
        default: return null;
      }
    } } };
  }, { settings, folder, failSave, failLoad });
}

async function openSettings(page, pipelines = PIPELINES) {
  await page.route('**/api/**', route => {
    const url = new URL(route.request().url());
    if (url.pathname === '/api/media-pipelines') return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(pipelines) });
    return route.continue({
      url: `http://127.0.0.1:${apiPort}${url.pathname}${url.search}`,
      headers: { ...route.request().headers(), authorization: `Bearer ${process.env.OFFICEKIT_UI_TEST_TOKEN}` },
    });
  });
  await page.goto('/');
  // Settings › Screenshots holds the capture bar. Startup can still send the window Home just after load.
  await expect(async () => {
    await page.evaluate(() => window.officekitOpenSettings('screenshots'));
    await expect(page.locator('[data-settings-pane="screenshots"]')).toBeVisible({ timeout: 1000 });
  }).toPass();
}

// Trim copied text changes copied text, not screenshots, so it lives in Settings › Clipboard & snippets.
const trimRow = page => page.locator('[data-settings-pane="clipboard"] #clipboard-trim-row');
async function openTrim(page) {
  await page.evaluate(() => window.officekitOpenSettings('clipboard'));
  await expect(trimRow(page)).toBeVisible();
}

// The capture shortcut select sits on the Screenshot editor, which is hidden while Settings is open.
async function chooseShortcut(page, value) {
  await page.evaluate(choice => {
    const select = document.getElementById('screenshot-shortcut');
    select.value = choice;
    select.dispatchEvent(new Event('change', { bubbles: true }));
  }, value);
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

test('the Capture bar section renders its twelve rows with the saved values', async ({ page }) => {
  await mockTauri(page);
  await openSettings(page);
  await expect(section(page)).toBeVisible();
  const heading = section(page).getByRole('heading', { name: 'Capture bar' });
  await expect(heading).toBeVisible();
  // The same heading size as the shortcut card above it.
  await expect(heading).toHaveCSS('font-size', '15px');
  await expect(page.locator('[data-settings-pane="screenshots"] #screenshot-shortcut-settings + #screenshot-capture-bar-settings')).toHaveCount(1);
  await expect(section(page).getByText('Each change saves as soon as you make it.')).toHaveCount(0);
  await expect(section(page).locator('[data-cb-row]')).toHaveCount(12);
  await expect(section(page).getByRole('checkbox', { name: 'Show the capture bar' })).toBeChecked();
  await expect(section(page).getByRole('checkbox', { name: 'OfficeKit capture shortcut' })).toBeChecked();
  await expect(section(page).getByRole('checkbox', { name: 'macOS screenshots (⌘⇧3 / 4 / 5)' })).toBeChecked();
  await expect(section(page).getByRole('checkbox', { name: 'Images copied to the clipboard' })).not.toBeChecked();
  await expect(section(page).getByRole('checkbox', { name: 'Trim copied text' })).toHaveCount(0);
  await expect(section(page).getByRole('combobox', { name: 'Auto-compress' })).toHaveValue('convert:webp');
  await expect(section(page).getByRole('combobox', { name: 'Close the preview after' })).toHaveValue('30');
  await expect(section(page).getByRole('combobox', { name: 'Keep originals' })).toHaveValue('7');
  await expect(section(page).getByRole('button', { name: 'Bottom right' })).toHaveAttribute('aria-pressed', 'true');
  await expect(section(page).getByRole('button', { name: 'Top left' })).toHaveAttribute('aria-pressed', 'false');
  await openTrim(page);
  await expect(trimRow(page).getByRole('checkbox', { name: 'Trim copied text' })).not.toBeChecked();
  await expect(trimRow(page).getByText('Removes spaces, tabs and blank lines from the start and end of text you copy. Spaces inside the text are kept.')).toBeVisible();
});

test('the corner options sit in the shared segmented control', async ({ page }) => {
  await mockTauri(page);
  await openSettings(page);
  const corner = section(page).locator('[role="group"][aria-labelledby="cb-corner-label"]');
  await expect(corner).toHaveClass(/ok-segmented/);
  await expect(corner.locator('button')).toHaveCount(4);
  await expect(section(page).locator('.ok-capture-bar-corner')).toHaveCount(0);
});

test('the shortcut help names the capture shortcut chosen in the Screenshot editor', async ({ page }) => {
  await mockTauri(page);
  await openSettings(page);
  const help = section(page).locator('#cb-shortcut-help');
  await expect(help).toHaveText('⌘⇧6 opens the preview instead of the main window');
  await chooseShortcut(page, '2');
  await expect(help).toHaveText('⌃⇧S opens the preview instead of the main window');
  await chooseShortcut(page, '0');
  await expect(help).toHaveText('Your capture shortcut opens the preview instead of the main window');
});

test('auto-compress lists the image pipelines only and keeps the fixed choices without PNG', async ({ page }) => {
  await mockTauri(page);
  await openSettings(page);
  const options = await section(page).getByRole('combobox', { name: 'Auto-compress' }).locator('option').allTextContents();
  expect(options).toEqual([
    'Compress, keep format',
    'Compress and convert to JPEG',
    'Compress and convert to WebP',
    'Compress and convert to AVIF',
    'Compress and convert to HEIC',
    'Run pipeline: Web sizes',
    'Off — just show the preview',
  ]);
  expect(options).not.toContain('Compress and convert to PNG');
});

test('a saved pipeline that is no longer listed still shows as the saved choice', async ({ page }) => {
  await mockTauri(page, { settings: { ...SETTINGS, autoAction: { kind: 'pipeline', pipelineId: MISSING_PIPELINE_ID } } });
  await openSettings(page);
  const auto = section(page).getByRole('combobox', { name: 'Auto-compress' });
  await expect(auto).toHaveValue(`pipeline:${MISSING_PIPELINE_ID}`);
  expect(await auto.locator('option').allTextContents()).toEqual([
    'Compress, keep format',
    'Compress and convert to JPEG',
    'Compress and convert to WebP',
    'Compress and convert to AVIF',
    'Compress and convert to HEIC',
    'Run pipeline: Web sizes',
    'Run pipeline: saved pipeline',
    'Off — just show the preview',
  ]);
  expect(await saveCalls(page)).toEqual([]);
});

test('the section is hidden when the native settings read fails, with no error text', async ({ page }) => {
  await mockTauri(page, { failLoad: true });
  await openSettings(page);
  await expect(section(page)).toBeHidden();
  await expect(page.getByText('The capture bar is available on macOS')).toHaveCount(0);
});

test('the macOS screenshot help names the folder the native side returns', async ({ page }) => {
  await mockTauri(page, { folder: '/Users/tester/Pictures/Shots' });
  await openSettings(page);
  await expect(section(page).locator('#cb-folder-help')).toHaveText('Watches /Users/tester/Pictures/Shots (from Screenshot.app › Options › Save to)');
});

test('the master switch saves only enabled', async ({ page }) => {
  await mockTauri(page);
  await openSettings(page);
  await section(page).getByRole('checkbox', { name: 'Show the capture bar' }).uncheck();
  await expect(section(page).getByRole('checkbox', { name: 'Show the capture bar' })).not.toBeChecked();
  expect(await saveCalls(page)).toEqual([{ update: { enabled: false } }]);
});

test('the OfficeKit capture shortcut switch saves only sources.shortcut', async ({ page }) => {
  await mockTauri(page);
  await openSettings(page);
  await section(page).getByRole('checkbox', { name: 'OfficeKit capture shortcut' }).uncheck();
  await expect(section(page).getByRole('checkbox', { name: 'OfficeKit capture shortcut' })).not.toBeChecked();
  expect(await saveCalls(page)).toEqual([{ update: { sources: { shortcut: false } } }]);
});

test('toggling macOS screenshots saves only that field', async ({ page }) => {
  await mockTauri(page, { settings: { ...SETTINGS, sources: { ...SETTINGS.sources, folder: false } } });
  await openSettings(page);
  await section(page).getByRole('checkbox', { name: 'macOS screenshots (⌘⇧3 / 4 / 5)' }).check();
  await expect(section(page).getByRole('checkbox', { name: 'macOS screenshots (⌘⇧3 / 4 / 5)' })).toBeChecked();
  expect(await saveCalls(page)).toEqual([{ update: { sources: { folder: true } } }]);
});

test('the clipboard switch saves only sources.clipboard', async ({ page }) => {
  await mockTauri(page);
  await openSettings(page);
  await section(page).getByRole('checkbox', { name: 'Images copied to the clipboard' }).check();
  await expect(section(page).getByRole('checkbox', { name: 'Images copied to the clipboard' })).toBeChecked();
  expect(await saveCalls(page)).toEqual([{ update: { sources: { clipboard: true } } }]);
});

test('the trim copied text switch in Clipboard & snippets saves only trimCopiedText', async ({ page }) => {
  await mockTauri(page);
  await openSettings(page);
  await openTrim(page);
  await trimRow(page).getByRole('checkbox', { name: 'Trim copied text' }).check();
  await expect(trimRow(page).getByRole('checkbox', { name: 'Trim copied text' })).toBeChecked();
  expect(await saveCalls(page)).toEqual([{ update: { trimCopiedText: true } }]);
});

test('trimming copied text works with the capture bar off', async ({ page }) => {
  await mockTauri(page, { settings: { ...SETTINGS, enabled: false } });
  await openSettings(page);
  await openTrim(page);
  const trim = trimRow(page).getByRole('checkbox', { name: 'Trim copied text' });
  await expect(trim).toBeEnabled();
  await trim.check();
  expect(await saveCalls(page)).toEqual([{ update: { trimCopiedText: true } }]);
});

test('auto-compress saves compress', async ({ page }) => {
  await mockTauri(page, { settings: { ...SETTINGS, autoAction: { kind: 'off' } } });
  await openSettings(page);
  await section(page).getByRole('combobox', { name: 'Auto-compress' }).selectOption({ label: 'Compress, keep format' });
  await expect(section(page).getByRole('combobox', { name: 'Auto-compress' })).toHaveValue('compress');
  expect(await saveCalls(page)).toEqual([{ update: { autoAction: { kind: 'compress' } } }]);
});

test('auto-compress saves convert to WebP', async ({ page }) => {
  await mockTauri(page, { settings: { ...SETTINGS, autoAction: { kind: 'compress' } } });
  await openSettings(page);
  await section(page).getByRole('combobox', { name: 'Auto-compress' }).selectOption({ label: 'Compress and convert to WebP' });
  await expect(section(page).getByRole('combobox', { name: 'Auto-compress' })).toHaveValue('convert:webp');
  expect(await saveCalls(page)).toEqual([{ update: { autoAction: { kind: 'convert', format: 'webp' } } }]);
});

test('auto-compress saves the pipeline by its UUID', async ({ page }) => {
  await mockTauri(page);
  await openSettings(page);
  await section(page).getByRole('combobox', { name: 'Auto-compress' }).selectOption({ label: 'Run pipeline: Web sizes' });
  await expect(section(page).getByRole('combobox', { name: 'Auto-compress' })).toHaveValue(`pipeline:${WEB_PIPELINE_ID}`);
  expect(await saveCalls(page)).toEqual([{ update: { autoAction: { kind: 'pipeline', pipelineId: WEB_PIPELINE_ID } } }]);
});

test('auto-compress saves off', async ({ page }) => {
  await mockTauri(page);
  await openSettings(page);
  await section(page).getByRole('combobox', { name: 'Auto-compress' }).selectOption({ label: 'Off — just show the preview' });
  await expect(section(page).getByRole('combobox', { name: 'Auto-compress' })).toHaveValue('off');
  expect(await saveCalls(page)).toEqual([{ update: { autoAction: { kind: 'off' } } }]);
});

test('choosing a close delay saves closeAfterSeconds', async ({ page }) => {
  await mockTauri(page);
  await openSettings(page);
  await section(page).getByRole('combobox', { name: 'Close the preview after' }).selectOption({ label: '1 minute' });
  await expect(section(page).getByRole('combobox', { name: 'Close the preview after' })).toHaveValue('60');
  expect(await saveCalls(page)).toEqual([{ update: { closeAfterSeconds: 60 } }]);
});

test('choosing Never until dismissed saves closeAfterSeconds 0', async ({ page }) => {
  await mockTauri(page);
  await openSettings(page);
  await section(page).getByRole('combobox', { name: 'Close the preview after' }).selectOption({ label: 'Never — until dismissed' });
  await expect(section(page).getByRole('combobox', { name: 'Close the preview after' })).toHaveValue('0');
  expect(await saveCalls(page)).toEqual([{ update: { closeAfterSeconds: 0 } }]);
});

test('choosing 30 days for originals saves keepOriginalsDays', async ({ page }) => {
  await mockTauri(page);
  await openSettings(page);
  await section(page).getByRole('combobox', { name: 'Keep originals' }).selectOption({ label: '30 days' });
  await expect(section(page).getByRole('combobox', { name: 'Keep originals' })).toHaveValue('30');
  expect(await saveCalls(page)).toEqual([{ update: { keepOriginalsDays: 30 } }]);
});

test('choosing a corner saves the corner and presses that option', async ({ page }) => {
  await mockTauri(page);
  await openSettings(page);
  await section(page).getByRole('button', { name: 'Top left' }).click();
  await expect(section(page).getByRole('button', { name: 'Top left' })).toHaveAttribute('aria-pressed', 'true');
  await expect(section(page).getByRole('button', { name: 'Bottom right' })).toHaveAttribute('aria-pressed', 'false');
  expect(await saveCalls(page)).toEqual([{ update: { corner: 'top-left' } }]);
});

test('with the bar off only the master switch shows', async ({ page }) => {
  await mockTauri(page, { settings: { ...SETTINGS, enabled: false } });
  await openSettings(page);
  await expect(section(page).getByRole('checkbox', { name: 'Show the capture bar' })).toBeVisible();
  await expect(section(page).getByRole('checkbox', { name: 'Show the capture bar' })).toBeEnabled();
  await expect(section(page).locator('#cb-details')).toBeHidden();
  const shown = await section(page).locator('[data-cb-row]').evaluateAll(nodes => nodes.filter(node => node.checkVisibility()).map(node => node.dataset.cbRow));
  expect(shown).toEqual(['enabled']);
});

test('with the bar on every row shows, sources first, then behaviour', async ({ page }) => {
  await mockTauri(page);
  await openSettings(page);
  await expect(section(page).locator('#cb-details')).toBeVisible();
  const shown = await section(page).locator('[data-cb-row]').evaluateAll(nodes => nodes.filter(node => node.checkVisibility()).map(node => node.dataset.cbRow));
  expect(shown).toEqual(['enabled', 'folder', 'shortcut', 'clipboard', 'autoAction', 'closeAfterSeconds', 'keepOriginalsDays', 'corner', 'maskStyle', 'maskFaces', 'maskBarcodes', 'maskNew']);
  await expect(section(page).locator('.ok-gs-sub')).toHaveText(['Show it for', 'Behaviour', 'Privacy']);
});

// Mask PII (MP-9, approved mock 2026-12-10): the Privacy group with its defaults, saving each field on its own.
test('the Privacy group shows its defaults and each control saves only its field', async ({ page }) => {
  await mockTauri(page);
  await openSettings(page);
  const style = section(page).getByRole('combobox', { name: 'Mask style' });
  await expect(style).toHaveValue('partial');
  await expect(style.locator('option')).toHaveText(['Partial (p•••@acme.com)', 'Black box', 'Pixelate', 'Blur']);
  await expect(section(page).getByRole('checkbox', { name: 'Also mask faces' })).toBeChecked();
  await expect(section(page).getByRole('checkbox', { name: 'Also mask QR codes and barcodes' })).toBeChecked();
  await expect(section(page).getByRole('checkbox', { name: 'Mask every new screenshot' })).not.toBeChecked();
  await expect(section(page).getByText('Runs before auto-compress. Restore original still undoes it')).toBeVisible();
  await style.selectOption('blur');
  await section(page).getByRole('checkbox', { name: 'Mask every new screenshot' }).check();
  await section(page).getByRole('checkbox', { name: 'Also mask faces' }).uncheck();
  expect(await saveCalls(page)).toEqual([
    { update: { privacy: { maskStyle: 'blur' } } },
    { update: { privacy: { maskNew: true } } },
    { update: { privacy: { maskFaces: false } } },
  ]);
  await expect(section(page).getByRole('checkbox', { name: 'Also mask QR codes and barcodes' })).toBeChecked();
  expect(await countedButtons(section(page))).toBe(0);
});

test('settings saved before Mask PII show the Privacy defaults', async ({ page }) => {
  const { privacy: _privacy, ...older } = SETTINGS;
  await mockTauri(page, { settings: older });
  await openSettings(page);
  await expect(section(page).getByRole('combobox', { name: 'Mask style' })).toHaveValue('partial');
  await expect(section(page).getByRole('checkbox', { name: 'Also mask faces' })).toBeChecked();
  await expect(section(page).getByRole('checkbox', { name: 'Mask every new screenshot' })).not.toBeChecked();
});

test('turning the bar on with no source on also turns on macOS screenshots', async ({ page }) => {
  await mockTauri(page, { settings: { ...SETTINGS, enabled: false, sources: { shortcut: false, folder: false, clipboard: false } } });
  await openSettings(page);
  await section(page).getByRole('checkbox', { name: 'Show the capture bar' }).check();
  await expect(section(page).getByRole('checkbox', { name: 'macOS screenshots (⌘⇧3 / 4 / 5)' })).toBeChecked();
  await expect(section(page).getByRole('checkbox', { name: 'OfficeKit capture shortcut' })).not.toBeChecked();
  await expect(section(page).getByRole('checkbox', { name: 'Images copied to the clipboard' })).not.toBeChecked();
  expect(await saveCalls(page)).toEqual([{ update: { enabled: true, sources: { folder: true } } }]);
});

test('turning the bar on keeps the sources already chosen', async ({ page }) => {
  await mockTauri(page, { settings: { ...SETTINGS, enabled: false, sources: { shortcut: false, folder: false, clipboard: true } } });
  await openSettings(page);
  await section(page).getByRole('checkbox', { name: 'Show the capture bar' }).check();
  await expect(section(page).getByRole('checkbox', { name: 'macOS screenshots (⌘⇧3 / 4 / 5)' })).not.toBeChecked();
  expect(await saveCalls(page)).toEqual([{ update: { enabled: true } }]);
});

test('the Screenshot editor holds no capture bar settings, only a link that opens them in Settings', async ({ page }) => {
  await mockTauri(page);
  await openSettings(page);
  await page.evaluate(() => switchTab('screenshot'));
  await expect(page.locator('#tab-screenshot #screenshot-capture-bar-settings')).toHaveCount(0);
  await expect(page.locator('#tab-screenshot [data-cb-row]')).toHaveCount(0);
  const link = page.locator('#screenshot-capture-bar-link');
  await expect(link).toHaveText('Capture bar settings');
  await expect(link).toHaveClass(/ok-text-link/);
  await link.click();
  await expect(page.locator('#tab-settings')).toBeVisible();
  await expect(page.locator('#settings-nav [data-settings-category="screenshots"]')).toHaveAttribute('aria-current', 'page');
  await expect(section(page)).toBeVisible();
  await expect(section(page)).toBeInViewport();
});

test('a failed save puts the control back and shows the error under the section', async ({ page }) => {
  await mockTauri(page, { failSave: true });
  await openSettings(page);
  const clipboard = section(page).getByRole('checkbox', { name: 'Images copied to the clipboard' });
  // A click, not check(): check() waits for the box to stay checked, and the failed save puts it straight back.
  await clipboard.click();
  await expect(clipboard).not.toBeChecked();
  await expect(section(page).locator('#screenshot-capture-bar-status')).toContainText('Could not save this. Nothing was changed.');
  expect(await saveCalls(page)).toEqual([{ update: { sources: { clipboard: true } } }]);
});

test('the section adds no counted buttons', async ({ page }) => {
  await mockTauri(page);
  await openSettings(page);
  await expect(section(page)).toBeVisible();
  await expect(section(page).locator('.btn')).toHaveCount(0);
  expect(await countedButtons(section(page))).toBe(0);
  // The four corner options are segmented toggles, so they are the only buttons in the section.
  await expect(section(page).getByRole('button')).toHaveCount(4);
});

test('the section is hidden when there is no native app', async ({ page }) => {
  await openSettings(page);
  await expect(section(page)).toBeHidden();
});
