import { expect, test } from '@playwright/test';
import { buttonCount } from './catalogue-real.mjs';
import { goTool } from './go-tool.mjs';
import { SHOT } from './screenshot-parity-kit.mjs';
import { calls, openSettings, pane, startSettings, status } from './settings-stub.mjs';

// Settings › Screenshots › Capture bar in the browser, on a stubbed shell: what the 1.0.190 window's capture bar spec
// asserted that the live Settings spec and tests/app-capture-bar-parity.test.mjs do not (ledger:
// docs/parity/test-migration/browser-pdf-images-screenshots.md).
const SETTINGS = { version: 1, enabled: true, sources: { shortcut: true, folder: true, clipboard: false }, autoAction: { kind: 'off' }, closeAfterSeconds: 60, keepOriginalsDays: 7, corner: 'bottom-right', trimCopiedText: false };
const SAVE = 'fn:(a,w)=>{ const u=a.update; w.__cb={...w.__cb,...u,sources:{...w.__cb.sources,...(u.sources||{})},privacy:{...(w.__cb.privacy||{}),...(u.privacy||{})}}; return w.__cb; }';
const PIPELINES = [{ id: '11111111-1111-4111-8111-111111111111', name: 'Shrink for Slack', media: 'image' }, { id: '22222222-2222-4222-8222-222222222222', name: 'Mute clips', media: 'video' }];
async function start(page, { settings = SETTINGS, native = {}, storage = {} } = {}) {
  const problems = await startSettings(page, { storage, native: { capture_bar_settings: 'fn:(a,w)=>w.__cb', capture_bar_settings_save: SAVE, capture_bar_screenshot_folder: { displayPath: '~/Desktop' },
    dictation_screen_recording_permission: { permission: 'granted' }, ...native }, api: {
    '/api/media-pipelines': route => route.fulfill({ json: PIPELINES }),
    '/api/clipboard/global-settings': route => route.fulfill({ json: { settings: { capture_enabled: true, expansion_enabled: false, capture_pause: 'off', capture_paused: false, panel_default_filter: 'all', skip_bundle_ids: [], retention_clips: 500, retention_days: 30 } } }),
    '/api/clipboard/history*': route => route.fulfill({ json: { clips: [], total: 0 } }),
    '/api/clipboard/snippets*': route => route.fulfill({ json: { snippets: [] } }),
  } });
  await page.evaluate(cb => { window.__cb = cb; }, settings);
  return problems;
}
const saves = page => calls(page, 'capture_bar_settings_save').then(list => list.map(a => a.update));
const sk = (page, key) => pane(page).locator(`[data-sk="${key}"]`);

test('each capture bar switch and choice saves only its own field, and the corner pressed is the corner shown', async ({ page }) => {
  await start(page);
  await openSettings(page, 'screenshots');
  await expect(sk(page, 'cb.enabled')).toHaveAttribute('aria-checked', 'true');
  await sk(page, 'cb.shortcut').click();
  await sk(page, 'cb.folder').click();
  await sk(page, 'cb.clipboard').click();
  await sk(page, 'cb.autoAction').selectOption('compress');
  await sk(page, 'cb.closeAfterSeconds').selectOption('120');
  await pane(page).locator('[data-sk="cb.corner"][data-v="top-left"]').click();
  await expect(pane(page).locator('[data-sk="cb.corner"][aria-checked="true"]')).toHaveAttribute('data-v', 'top-left');
  await sk(page, 'cb.enabled').click();
  expect(await saves(page)).toEqual([
    { sources: { shortcut: false } }, { sources: { folder: false } }, { sources: { clipboard: true } },
    { autoAction: { kind: 'compress' } }, { closeAfterSeconds: 120 }, { corner: 'top-left' }, { enabled: false },
  ]);
  // Off: only the master switch is left of the capture bar's rows; the shortcut picker stays.
  await expect(sk(page, 'cb.enabled')).toHaveAttribute('aria-checked', 'false');
  for (const key of ['cb.folder', 'cb.shortcut', 'cb.clipboard', 'cb.autoAction', 'cb.closeAfterSeconds', 'cb.keepOriginalsDays', 'cb.corner', 'cb.maskStyle']) await expect(sk(page, key)).toHaveCount(0);
  await expect(sk(page, 'shot.shortcut')).toBeVisible();
  expect(await buttonCount(page)).toBeLessThanOrEqual(3);
});

test('Auto-compress lists the fixed choices without PNG and only the image pipelines, and saves a pipeline by its id', async ({ page }) => {
  await start(page);
  await openSettings(page, 'screenshots');
  await expect(sk(page, 'cb.autoAction').locator('option')).toHaveText(['Compress, keep format', 'Compress and convert to JPEG', 'Compress and convert to WebP', 'Compress and convert to AVIF', 'Compress and convert to HEIC',
    'Run pipeline: Shrink for Slack', 'Off — just show the preview']);
  await expect(sk(page, 'cb.autoAction')).toHaveValue('off');
  await sk(page, 'cb.autoAction').selectOption({ label: 'Run pipeline: Shrink for Slack' });
  expect((await saves(page)).at(-1)).toEqual({ autoAction: { kind: 'pipeline', pipelineId: PIPELINES[0].id } });
  await expect(status(page)).toHaveText('');
});

test('the capture shortcut’s help names the shortcut chosen above it', async ({ page }) => {
  await start(page);
  await openSettings(page, 'screenshots');
  const row = pane(page);
  await expect(row).toContainText('⌘⇧6 opens the preview instead of the main window');
  await sk(page, 'shot.shortcut').selectOption('2');
  await expect(row).toContainText('⌃⇧S opens the preview instead of the main window');
  await sk(page, 'shot.shortcut').selectOption('0');
  await expect(row).toContainText('Your capture shortcut opens the preview instead of the main window');
});

test('a saved pipeline that is no longer listed still shows as the saved choice, and nothing is saved by showing it', async ({ page }) => {
  const gone = '99999999-9999-4999-8999-999999999999';
  await start(page, { settings: { ...SETTINGS, autoAction: { kind: 'pipeline', pipelineId: gone } } });
  await openSettings(page, 'screenshots');
  await expect(sk(page, 'cb.autoAction')).toHaveValue(`pipeline:${gone}`);
  await expect(sk(page, 'cb.autoAction').locator('option:checked')).toHaveText('Run pipeline: saved pipeline');
  await expect(sk(page, 'cb.autoAction').locator('option')).toHaveCount(8);
  expect(await saves(page)).toEqual([]);
});

for (const [why, answer] of [['cannot be read', 'fn:()=>{ throw "The capture bar is available on macOS 14 or later."; }'], ['are not there', 'fn:()=>null']]) test(`when the capture bar’s settings ${why} its rows are left out, with no error text`, async ({ page }) => {
  await start(page, { native: { capture_bar_settings: answer } });
  await openSettings(page, 'screenshots');
  await expect(sk(page, 'shot.shortcut')).toBeVisible();
  for (const key of ['cb.enabled', 'cb.folder', 'cb.autoAction', 'cb.corner']) await expect(sk(page, key)).toHaveCount(0);
  await expect(pane(page)).not.toContainText('The capture bar is available');
  await expect(status(page)).toHaveText('');
});

test('Trim copied text, in Clipboard & snippets, saves only its own field, also while the capture bar is off', async ({ page }) => {
  await start(page, { settings: { ...SETTINGS, enabled: false } });
  await openSettings(page, 'clipboard');
  const trim = sk(page, 'cb.trimCopiedText');
  await expect(trim).toHaveAttribute('aria-checked', 'false');
  await trim.click();
  await expect(trim).toHaveAttribute('aria-checked', 'true');
  expect(await saves(page)).toEqual([{ trimCopiedText: true }]);
});

test('the Image editor holds no capture bar settings; its Image menu has a link that opens them in Settings › Screenshots', async ({ page }) => {
  await start(page);
  await goTool(page, 'screenshot_editor');
  await expect(page.locator('#v-tool #tab-screenshot')).toBeVisible();
  await expect(page.locator('#tab-screenshot [data-sk^="cb."]')).toHaveCount(0);
  await page.locator('#screenshot-file-input').setInputFiles({ name: 'shot.png', mimeType: 'image/png', buffer: SHOT });
  await expect(page.locator('#screenshot-canvas')).toBeVisible();
  await page.locator('#screenshot-image-menu > summary').click();
  await page.getByRole('menuitem', { name: 'Capture bar settings' }).click();
  await expect(page.locator('#v-settings h1')).toHaveText(/Screenshots/);
  await expect(sk(page, 'cb.enabled')).toBeInViewport();
  await expect(sk(page, 'cb.enabled')).toHaveAttribute('aria-checked', 'true');
});
