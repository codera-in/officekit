import { test, expect } from '@playwright/test';
import fs from 'node:fs/promises';
import { setTheme } from './theme-helper.mjs';
import os from 'node:os';
import path from 'node:path';

test.beforeEach(async ({ context, page }) => {
  await context.addInitScript(() => {
    // Background status reads the desktop shell makes at startup; they are not part of these flows.
    const startupReads = new Set(['ergonomics_get_state', 'screenshot_shortcut_configure', 'dictation_model_status', 'dictation_hotkey_status', 'dictation_microphone_permission', 'dictation_accessibility_permission']);
    window.__TAURI__ = { event: { listen: async () => () => {} }, core: { invoke: async (command, args) => {
      if (startupReads.has(command)) return null;
      // A queue answers successive pickers in order (file A, then file B); otherwise one fixed selection.
      if (command === 'file_selection_open') return window.__officekitTestSelectionQueue?.length ? window.__officekitTestSelectionQueue.shift() : window.__officekitTestSelection;
      if (command === 'file_job_reveal') { window.__officekitRevealedItem = args; return; }
      if (command === 'result_copy_text') { window.__officekitCopiedText = args.text; return; }
      if (command === 'result_save') { window.__officekitSavedFile = args; return { state: 'saved', name: args.suggestedName }; }
      throw new Error(`Unexpected native test command: ${command}`);
    } } };
  });
  await context.route('**/api/**', async route => {
    const url = new URL(route.request().url());
    await route.continue({
      url: `http://127.0.0.1:19873${url.pathname}${url.search}`,
      headers: { ...route.request().headers(), authorization: `Bearer ${process.env.OFFICEKIT_UI_TEST_TOKEN}`, origin: 'tauri://localhost' },
    });
  });
  await page.goto('/');
  await page.locator('[data-sidebar-tab="tools"]').click();
});

async function authorizeSelection(page, selectedPath, access = 'read') {
  const canonicalPath = await fs.realpath(selectedPath);
  const response = await page.request.post('http://127.0.0.1:19873/api/file-selections', {
    headers: {
      authorization: `Bearer ${process.env.OFFICEKIT_UI_TEST_TOKEN}`,
      'X-OfficeKit-Native-Grant': process.env.OFFICEKIT_UI_TEST_NATIVE_GRANT_TOKEN,
      origin: 'tauri://localhost',
    },
    data: { paths: [canonicalPath], access },
  });
  expect(response.status()).toBe(201);
  const selection = await response.json();
  await page.evaluate(value => { window.__officekitTestSelection = value; }, selection);
  return selection;
}

test('file checksum uses the selected original and exposes complete Copy and Download actions', async ({ page }) => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'officekit-direct-hash-'));
  const original = path.join(root, 'original.txt');
  await fs.writeFile(original, 'OfficeKit original fixture\n');
  try {
    await authorizeSelection(page, original);
    await page.evaluate(() => selectSearchTool('file_hash'));
    await page.getByRole('button', { name: 'Choose files…', exact: true }).click();
    await page.locator('#direct-file-run').click();
    await expect(page.locator('#direct-file-results')).toBeVisible();
    await expect(page.locator('#direct-file-results')).toContainText('original.txt');
    await expect(page.locator('#direct-file-results')).toContainText('1fd11533');
    const actions = page.locator('#direct-file-results .officekit-result-actions');
    await actions.getByRole('button', { name: 'Copy report' }).click();
    await expect(actions).toContainText('Copied to clipboard.');
    expect(await page.evaluate(() => window.__officekitCopiedText)).toContain('1fd11533');
    await actions.getByRole('button', { name: 'Download' }).click();
    await expect(actions).toContainText('Saved file-result.json.');
    const saved = await page.evaluate(() => window.__officekitSavedFile);
    expect(saved.suggestedName).toBe('file-result.json');
    expect(JSON.parse(Buffer.from(saved.base64Data, 'base64').toString('utf8')).files[0].name).toBe('original.txt');
    expect(await fs.readdir(root)).toEqual(['original.txt']);
  } finally { await fs.rm(root, { recursive: true, force: true }); }
});

test('rename preview becomes stale after edits and applies only the refreshed mapping to originals', async ({ page }) => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'officekit-direct-rename-'));
  const original = path.join(root, 'quarterly.txt');
  await fs.writeFile(original, 'unchanged bytes');
  try {
    await authorizeSelection(page, root, 'read-write');
    await page.evaluate(() => selectSearchTool('batch_rename'));
    await page.getByRole('button', { name: 'Choose files…', exact: true }).click();
    await page.locator('#direct-rename-pattern').selectOption('affix');
    await page.locator('#direct-rename-prefix').fill('reviewed-');
    await page.locator('#direct-file-run').click();
    await expect(page.locator('#direct-file-run')).toHaveText('Apply rename');
    await page.locator('#direct-rename-suffix').fill('-final');
    await expect(page.locator('#direct-file-run')).toHaveText('Preview rename');
    await expect(page.locator('#direct-file-results')).toBeHidden();
    await page.locator('#direct-file-run').click();
    await expect(page.locator('#direct-file-run')).toHaveText('Apply rename');
    await page.locator('#direct-file-run').click();
    await expect(page.locator('#direct-file-status')).toContainText('Result ready.');
    expect(await fs.readFile(path.join(root, 'reviewed-quarterly-final.txt'), 'utf8')).toBe('unchanged bytes');
    expect(await fs.readdir(root)).toEqual(['reviewed-quarterly-final.txt']);
  } finally { await fs.rm(root, { recursive: true, force: true }); }
});

test('browser-only file selection explains that direct access requires the desktop app', async ({ page }) => {
  await page.evaluate(() => { delete window.__TAURI__; selectSearchTool('file_type'); });
  await page.getByRole('button', { name: 'Choose files…', exact: true }).click();
  await expect(page.locator('#direct-file-status')).toContainText('No files have been copied');
  await expect(page.locator('#direct-file-run')).toBeDisabled();
});

test('adding an unsupported archive explains the limitation and disables extraction', async ({ page }) => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'officekit-unsupported-archive-'));
  const archive = path.join(root, 'legacy.sitx');
  await fs.writeFile(archive, 'unsupported archive fixture');
  try {
    await authorizeSelection(page, archive);
    await page.evaluate(() => { switchTab('workspace'); officekitOpenDirectFileTool('archive'); });
    await expect(page.locator('#direct-file-options details summary')).toContainText('Format support (42)');
    // The reference table stays closed behind its disclosure until the user opens it.
    await expect(page.locator('#direct-file-options details table')).toBeHidden();
    await page.locator('#direct-file-options details summary').click();
    await expect(page.locator('#direct-file-options details table')).toBeVisible();
    await page.locator('#direct-file-options details summary').click();
    await page.getByRole('button', { name: 'Choose files…', exact: true }).click();
    const results = page.locator('#direct-file-results');
    await expect(results).toContainText('SITX files aren’t supported yet.');
    await expect(results).toContainText('can’t open or extract this format');
    await expect(page.locator('#direct-file-run')).toBeDisabled();
  } finally { await fs.rm(root, { recursive: true, force: true }); }
});

test('the subfolders checkbox keeps its own size and sits beside its label', async ({ page }) => {
  await page.evaluate(() => { switchTab('workspace'); officekitOpenDirectFileTool('symlink_inspector'); });
  const box = page.locator('#direct-include-subfolders');
  await expect(box).toBeVisible();
  const shape = await box.evaluate(node => {
    const input = node.getBoundingClientRect();
    const label = node.parentElement.getBoundingClientRect();
    return { square: Math.abs(input.width - input.height) <= 2, small: input.height <= 24, beside: label.height < input.height + 40, level: Math.abs((input.top + input.height / 2) - (label.top + label.height / 2)) <= 2 };
  });
  expect(shape).toEqual({ square: true, small: true, beside: true, level: true });
});

test('file type detector reports content signatures and extension mismatches', async ({ page }, testInfo) => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'officekit-direct-file-type-'));
  const mislabeled = path.join(root, 'photo.png');
  await fs.copyFile(path.resolve('tests/fixtures/similar-images/cc0/dog-on-road.jpg'), mislabeled);
  try {
    await authorizeSelection(page, mislabeled);
    await page.evaluate(() => selectSearchTool('file_type'));
    await fs.mkdir(path.resolve('docs/verification/tool-unification/before'), { recursive: true });
    await page.screenshot({ path: path.resolve(`docs/verification/tool-unification/before/file_type-initial-${testInfo.project.name}.png`), fullPage: true });
    await page.getByRole('button', { name: 'Choose files…', exact: true }).click();
    await page.locator('#direct-file-run').click();
    const results = page.locator('#direct-file-results');
    await expect(results).toContainText('photo.png');
    await expect(results).toContainText('JPEG');
    await expect(results).toContainText('image/jpeg');
    await expect(results).toContainText('No');
    const actions = results.locator('.officekit-result-actions');
    await expect(actions).toHaveAttribute('data-officekit-docked', 'true');
    await expect(page.locator('#officekit-tool-actions')).toBeVisible();
    await fs.mkdir(path.resolve('docs/verification/tool-unification/after'), { recursive: true });
    await actions.getByRole('button', { name: 'Copy report' }).click();
    await expect(actions).toContainText('Copied to clipboard.');
    const copied = JSON.parse(await page.evaluate(() => window.__officekitCopiedText));
    expect(copied).toMatchObject({ total_files: 1, complete: true });
    expect(copied.files).toHaveLength(1);
    expect(copied.files[0]).toMatchObject({ name: 'photo.png', detected_type: 'JPEG', mime_type: 'image/jpeg', extension_matches: false });
    await actions.getByRole('button', { name: 'Download' }).click();
    await expect(actions).toContainText('Saved file-result.json.');
    const saved = await page.evaluate(() => window.__officekitSavedFile);
    expect(saved.suggestedName).toBe('file-result.json');
    expect(JSON.parse(Buffer.from(saved.base64Data, 'base64').toString('utf8'))).toEqual(copied);
    expect(await page.locator('#officekit-tool-actions button:visible').count()).toBeLessThanOrEqual(3);
    await page.screenshot({ path: path.resolve(`docs/verification/tool-unification/after/file_type-result-${testInfo.project.name}.png`), fullPage: true });
  } finally { await fs.rm(root, { recursive: true, force: true }); }
});

test('file comparison finds the first byte difference and preserves both originals', async ({ page }, testInfo) => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'officekit-direct-file-compare-'));
  const first = path.join(root, 'first.txt');
  const second = path.join(root, 'second.txt');
  await fs.writeFile(first, 'alpha\n');
  await fs.writeFile(second, 'alphi\n');
  try {
    const selectionA = await authorizeSelection(page, first);
    const selectionB = await authorizeSelection(page, second);
    await page.evaluate(() => selectSearchTool('file_compare'));
    await expect(page.locator('#direct-file-title')).toHaveText('Compare two files');
    await expect(page.locator('#officekit-tool-action-summary')).toBeHidden();
    await expect(page.locator('#officekit-tool-actions')).toHaveCSS('height', '64px');
    await page.evaluate(([a, b]) => { window.__officekitTestSelectionQueue = [a, b]; }, [selectionA, selectionB]);
    await fs.mkdir(path.resolve('docs/verification/tool-unification/before'), { recursive: true });
    await page.screenshot({ path: path.resolve(`docs/verification/tool-unification/before/file_compare-initial-${testInfo.project.name}.png`), fullPage: true });
    // Each pick is async (it registers the selection); wait for its slot to fill before the next one.
    await page.locator('#direct-choose-files').click();
    await expect(page.locator('#direct-choose-files')).toHaveText('Change file A…');
    await page.locator('#direct-folder-b').click();
    await expect(page.locator('#direct-folder-b')).toHaveText('Change file B…');
    await page.locator('#direct-file-run').click();
    const results = page.locator('#direct-file-results');
    await expect(results).toContainText('Files differ');
    await expect(results).toContainText('first difference at byte 4');
    await expect(results).toContainText('File A');
    await expect(results).toContainText('File B');
    await expect(page.locator('#officekit-tool-actions')).toBeVisible();
    const actions = results.locator('.officekit-result-actions');
    await expect(actions).toHaveAttribute('data-officekit-docked', 'true');
    await actions.getByRole('button', { name: 'Copy report' }).click();
    await expect(actions).toContainText('Copied to clipboard.');
    const copied = JSON.parse(await page.evaluate(() => window.__officekitCopiedText));
    expect(copied).toMatchObject({ equal: false, first_difference_offset: 4, size_a: 6, size_b: 6 });
    expect(copied.sha256_a).not.toBe(copied.sha256_b);
    expect(JSON.stringify(copied)).not.toContain('private fixture data');
    await actions.getByRole('button', { name: 'Download' }).click();
    await expect(actions).toContainText('Saved file-result.json.');
    const saved = await page.evaluate(() => window.__officekitSavedFile);
    expect(saved.suggestedName).toBe('file-result.json');
    expect(JSON.parse(Buffer.from(saved.base64Data, 'base64').toString('utf8'))).toEqual(copied);
    expect(await page.locator('#officekit-tool-actions button:visible').count()).toBeLessThanOrEqual(3);
    await fs.mkdir(path.resolve('docs/verification/tool-unification/after'), { recursive: true });
    await page.screenshot({ path: path.resolve(`docs/verification/tool-unification/after/file_compare-result-${testInfo.project.name}.png`), fullPage: true });
    expect(await fs.readFile(first, 'utf8')).toBe('alpha\n');
    expect(await fs.readFile(second, 'utf8')).toBe('alphi\n');
  } finally { await fs.rm(root, { recursive: true, force: true }); }
});
