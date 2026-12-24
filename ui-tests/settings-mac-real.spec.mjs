import { expect, test } from '@playwright/test';
import { buttonCount } from './catalogue-real.mjs';
import { calls, openSettings, pane, startSettings, status } from './settings-stub.mjs';

// Settings › Clipboard & snippets, Launcher, Windows & desktops and Screenshots on a stubbed shell (plan
// 2026-12-20-redesign-phase-f-settings, F-5/F-6): this Mac's global desktop, clipboard store and capture bar, never the
// sample; every change goes through global_desktop_configure, /api/clipboard/global-settings or capture_bar_settings_save.
const granted = { permission: 'granted' };
const desk = { enabled: true, openAtLogin: true, snippetsEnabled: false, launcherEnabled: true, launcherShowApps: true, launcherShowTools: false, launcherShowSnippets: true,
  quickCalculator: true, quickUuid: false, quickPassword: true, quickPasswordLength: 24, quickPasswordSymbols: '!?', launcherFilters: { all: { keyCode: 18, modifierMask: 1 } },
  windowsEnabled: true, edgeDrag: false, windowGap: 8, windowSkipApps: ['com.apple.Safari'],
  shortcuts: { 'clipboard.history': { keyCode: 9, modifierMask: 10 }, 'snippets.panel': { keyCode: 1, modifierMask: 10 }, 'launcher.open': { keyCode: 49, modifierMask: 3 }, 'window.left-half': { keyCode: 123, modifierMask: 3 } } };
const cb = { version: 1, enabled: true, sources: { shortcut: false, folder: true, clipboard: false }, autoAction: { kind: 'convert', format: 'webp' }, closeAfterSeconds: 60, keepOriginalsDays: 30, corner: 'top-left', trimCopiedText: true, privacy: { maskStyle: 'blur', maskFaces: false, maskBarcodes: true, maskNew: false } };
const NATIVE = {
  dictation_microphone_permission: granted, dictation_accessibility_permission: granted, dictation_screen_recording_permission: granted, calendar_permission_status: granted,
  global_desktop_status: 'fn:(a,w)=>({ available: true, settings: w.__desk, registrationFailures: [], accessibility: "trusted" })',
  global_desktop_configure: 'fn:(a,w)=>{ if (a.settings.windowGap === 13) throw "The gap could not be saved."; w.__desk = a.settings; return { available: true, settings: a.settings, registrationFailures: [] }; }',
  capture_bar_settings: 'fn:(a,w)=>w.__cb',
  capture_bar_settings_save: 'fn:(a,w)=>{ const u=a.update; w.__cb={...w.__cb,...u,sources:{...w.__cb.sources,...(u.sources||{})},privacy:{...w.__cb.privacy,...(u.privacy||{})}}; return w.__cb; }',
  capture_bar_screenshot_folder: { displayPath: '~/Pictures/Shots' },
  quick_controls_status: { desktops: true, clipboardHistory: true, launcher: true },
};
async function start(page, extra = {}) {
  let py = { capture_enabled: true, expansion_enabled: false, capture_pause: 'off', capture_paused: false, panel_default_filter: 'images', skip_bundle_ids: ['com.agilebits.onepassword7'], retention_clips: 800, retention_days: 45 };
  const posts = [];
  const problems = await startSettings(page, { native: NATIVE, ...extra, api: {
    '/api/clipboard/global-settings': async route => { if (route.request().method() === 'POST') { const b = route.request().postDataJSON(); posts.push(b); py = { ...py, ...b }; }
      await route.fulfill({ json: { settings: py } }); },
    '/api/clipboard/history*': route => route.fulfill({ json: { clips: [{ id: 'c1', content_type: 'text', text_content: 'Invoice 2291 total', source_app: 'Mail', created_at: Date.now() / 1000 }], total: 41 } }),
    '/api/clipboard/snippets*': route => route.fulfill({ json: { snippets: [{ id: 's1', trigger_key: ';hi', title: 'Greeting' }] } }),
    '/api/media-pipelines': route => route.fulfill({ json: [{ id: 'p1', name: 'Web-ready', media: 'image' }] }),
  } });
  await page.evaluate(([d, c]) => { window.__desk = d; window.__cb = c; }, [desk, cb]);
  return { problems, posts };
}

test('Clipboard & snippets shows this Mac\'s settings and recent clips; changes save to the store or the shell', async ({ page }) => {
  const { problems, posts } = await start(page);
  await openSettings(page, 'clipboard');
  const p = pane(page);
  await expect(p.locator('[data-sk="py.capture_enabled"]')).toHaveAttribute('aria-checked', 'true');
  await expect(p.locator('[data-sk="py.panel_default_filter"][aria-pressed="true"]')).toHaveText('Images');
  await expect(p.locator('[data-sk="sc.clipboard.history"]')).toHaveText('⌥⌘V');
  await expect(p.locator('[aria-label="Keep up to"]')).toHaveValue('800');
  await expect(p.locator('[data-sk="cb.trimCopiedText"]')).toHaveAttribute('aria-checked', 'true');
  await expect(p).toContainText('1 app: 1Password 7');
  await expect(p).toContainText('Invoice 2291 total');
  await expect(p).toContainText('Show all 41 clips');
  await expect(p).toContainText('Greeting');
  await expect(p).not.toContainText('Quarterly numbers'); // the sample clip
  await expect(p).not.toContainText(';addr'); // the sample snippet
  expect(await buttonCount(page)).toBeLessThanOrEqual(3);
  await p.locator('[data-sk="py.capture_pause"][data-sv="1h"]').click();
  await expect.poll(() => posts.at(-1)).toEqual({ capture_pause: '1h' });
  await p.locator('[data-sk="desk.snippetsEnabled"]').click();
  await expect(p.locator('[data-sk="desk.snippetsEnabled"]')).toHaveAttribute('aria-checked', 'true');
  expect((await calls(page, 'global_desktop_configure')).at(-1).settings.snippetsEnabled).toBe(true);
  await p.locator('[aria-label="Keep up to"]').fill('20');
  await p.locator('[aria-label="Keep up to"]').press('Tab');
  await expect(p).toContainText('Keep between 50 and 5000 clips.');
  expect(posts.some(b => 'retention_clips' in b)).toBe(false);
  await p.locator('[data-sk="sc.clipboard.history"]').click();
  await page.keyboard.press('Meta+Shift+KeyC');
  await expect.poll(async () => (await calls(page, 'global_desktop_configure')).at(-1).settings.shortcuts['clipboard.history']).toEqual({ keyCode: 8, modifierMask: 12 });
  expect(problems).toEqual([]);
});

test('Launcher: switches, checks, password rules and filter keys', async ({ page }) => {
  await start(page);
  await openSettings(page, 'launcher');
  const p = pane(page);
  await expect(p.locator('[data-sk="desk.launcherShowTools"]')).toHaveAttribute('aria-checked', 'false');
  await expect(p.locator('[data-sk="desk.quickUuid"]')).toHaveAttribute('aria-checked', 'false');
  await expect(p.locator('[aria-label="Default length"]')).toHaveValue('24');
  await expect(p.locator('[data-sk="sc.launcher.open"]')).toHaveText('⌃⌥Space');
  await p.locator('[data-sk="desk.launcherShowTools"]').click();
  await expect(p.locator('[data-sk="desk.launcherShowTools"]')).toHaveAttribute('aria-checked', 'true');
  await p.locator('[aria-label="Allowed special characters"]').fill('!!');
  await p.locator('[aria-label="Allowed special characters"]').press('Tab');
  await expect(status(page)).toHaveText('Use up to 32 unique ASCII punctuation characters.');
  await p.locator('[data-sk="desk.filters.reset"]').click();
  await expect.poll(async () => (await calls(page, 'global_desktop_configure')).at(-1).settings.launcherFilters).toEqual({});
});

test('Windows: gap, ignored apps, one list of shortcuts, snap areas and a refused save', async ({ page }) => {
  await start(page, { native: { ...NATIVE, list_installed_apps: [{ name: 'Figma', bundleId: 'com.figma.Desktop' }] } });
  // The 1.0.190 letters for the OfficeKit window: the one changed by hand moves to the shared shortcuts, once.
  await page.evaluate(() => localStorage.setItem('officekit.window-snap-shortcuts', JSON.stringify({ center: 'x', maximize: 'Enter' })));
  await openSettings(page, 'windows');
  const p = pane(page), last = async () => (await calls(page, 'global_desktop_configure')).at(-1).settings;
  await expect.poll(async () => (await last()).shortcuts['window.center']).toEqual({ keyCode: 7, modifierMask: 3 });
  expect(await page.evaluate(() => localStorage.getItem('officekit.window-snap-shortcuts'))).toBeNull();
  await expect(p.locator('.wn-l')).toHaveCount(41);
  await expect(p.locator('button').filter({ visible: true })).toHaveCount(2); // the Every app / Only OfficeKit toggle
  await expect(p.locator('[data-sk="quick.desktops"]')).toHaveAttribute('aria-checked', 'true');
  await expect(p.locator('[aria-label="Gap between windows"]')).toHaveValue('8');
  await p.locator('[aria-label="Gap between windows"]').fill('13');
  await p.locator('[aria-label="Gap between windows"]').press('Tab');
  await expect(status(page)).toHaveText('The gap could not be saved.');
  await expect(p.locator('[aria-label="Gap between windows"]')).toHaveValue('8');
  // Ignored apps are chosen by name.
  await p.locator('[data-wn="ignore"]').selectOption({ label: 'Figma' });
  await expect.poll(async () => (await last()).windowIgnoredApps).toEqual(['com.figma.Desktop']);
  await p.getByRole('button', { name: 'Stop ignoring Figma' }).click();
  await expect.poll(async () => (await last()).windowIgnoredApps).toEqual([]);
  // Record, a taken combination, clear.
  await p.locator('[data-wn="rec"][data-v="window.first-fourth"]').click();
  await page.keyboard.press('Control+Alt+KeyX');
  await expect(p.locator('.wn-l', { hasText: 'First fourth' })).toContainText('⌃⌥X is used by Center.');
  await page.keyboard.press('Control+Alt+Digit1');
  await expect.poll(async () => (await last()).shortcuts['window.first-fourth']).toEqual({ keyCode: 18, modifierMask: 3 });
  await p.locator('[data-wn="clear"][data-v="window.first-fourth"]').click();
  await expect.poll(async () => 'window.first-fourth' in (await last()).shortcuts).toBe(false);
  // Snap areas show once dragging is on; behaviour saves by name.
  if (await p.locator('[data-wn="area"]').count() === 0) await p.locator('[data-wn="tg"][data-v="edge"]').click();
  await p.locator('[data-wn="area"][data-v="left"]').selectOption('first-third');
  await expect.poll(async () => (await last()).windowSnapAreas.left).toBe('first-third');
  await p.locator('[data-wn="repeat"]').selectOption('cycle-size');
  await expect.poll(async () => (await last()).windowRepeat).toBe('cycle-size');
  // Only OfficeKit: the same shortcuts, applied to this window.
  await p.locator('[data-wn="scope"][data-v="own"]').click();
  await expect.poll(async () => (await last()).windowsEnabled).toBe(false);
  await expect(p.locator('[data-wn="area"]')).toHaveCount(0);
  await page.evaluate(() => window.__listeners['window-snap-preview'].forEach(f => f({ payload: { action: 'left-half' } })));
  await expect(p.locator('.sk-snap')).toHaveText('Pause to snap left half');
  await page.evaluate(() => window.__listeners['window-snap-preview'].forEach(f => f({ payload: { action: null } })));
  await expect(p.locator('.sk-snap')).toBeHidden();
  await page.locator('#v-settings h1').click();
  await page.keyboard.press('Control+Alt+KeyX');
  expect((await calls(page, 'window_snap')).at(-1)).toEqual({ action: 'center' });
});

test('Screenshots: the capture bar as saved, and each change through capture_bar_settings_save', async ({ page }) => {
  await start(page);
  await openSettings(page, 'screenshots');
  const p = pane(page);
  await expect(p.locator('[data-sk="cb.autoAction"]')).toHaveValue('convert:webp');
  await expect(p.locator('[data-sk="cb.closeAfterSeconds"]')).toHaveValue('60');
  await expect(p.locator('[data-sk="cb.maskStyle"]')).toHaveValue('blur');
  await expect(p.locator('[data-sk="cb.corner"][aria-checked="true"]')).toHaveAttribute('data-v', 'top-left');
  await expect(p).toContainText('Watches ~/Pictures/Shots');
  await expect(p.locator('[data-sk="cb.autoAction"] option[value="pipeline:p1"]')).toHaveText('Run pipeline: Web-ready');
  await p.locator('[data-sk="cb.maskFaces"]').click();
  expect((await calls(page, 'capture_bar_settings_save')).at(-1)).toEqual({ update: { privacy: { maskFaces: true } } });
  await page.evaluate(() => { window.__fail.capture_bar_settings_save = 'Choose 30 seconds, 1, 2 or 5 minutes, or Never.'; });
  await p.locator('[data-sk="cb.closeAfterSeconds"]').selectOption('300');
  await expect(status(page)).toHaveText('Choose 30 seconds, 1, 2 or 5 minutes, or Never.');
  await expect(p.locator('[data-sk="cb.closeAfterSeconds"]')).toHaveValue('60');
  await page.evaluate(() => { delete window.__fail.capture_bar_settings_save; });
  await p.locator('[data-sk="cb.enabled"]').click();
  await expect(p.locator('[data-sk="cb.maskFaces"]')).toHaveCount(0);
  await p.locator('[data-sk="shot.shortcut"]').selectOption('2');
  expect((await calls(page, 'screenshot_shortcut_configure')).at(-1)).toEqual({ choice: 2 });
});

test('a locked Mac reads nothing paid and saves nothing from these panes', async ({ page }) => {
  await start(page, { lic: 'locked' });
  await openSettings(page, 'launcher');
  await expect(pane(page).locator('.ro-line')).toBeVisible();
  await pane(page).locator('[data-sk]').first().click();
  await expect(page.getByRole('heading', { name: 'Activate OfficeKit' })).toBeVisible();
  const sent = await page.evaluate(() => window.__calls.map(c => c.command));
  expect(sent.filter(c => /^(global_desktop_configure|capture_bar_settings_save|window_snap|screenshot_shortcut_configure)/.test(c))).toEqual([]);
});

// A switch that needs a missing permission is drawn Off and aria-disabled with "Needs Accessibility": clicking it says
// so and saves nothing (it used to flip the stored value through global_desktop_configure behind the Off switch).
test('a switch that needs a missing permission saves nothing when clicked', async ({ page }) => {
  await start(page, { native: { ...NATIVE, dictation_accessibility_permission: { permission: 'denied' } } });
  await openSettings(page, 'windows');
  const row = pane(page).locator('[data-wn="tg"][data-v="edge"]');
  await expect(row).toHaveAttribute('aria-disabled', 'true');
  await row.click({ force: true });
  await expect(page.locator('#toast')).toContainText('Needs App control');
  await page.waitForTimeout(300);
  expect(await calls(page, 'global_desktop_configure')).toEqual([]);
});

// Owner, 2026-12-23: a short card beside a tall one left a hole on a wide window. Cards pack down each column.
for (const [width, height] of [[1728, 1000], [3440, 1440]]) test(`no Settings page has a hole between its cards at ${width} px`, async ({ page }) => {
  await page.setViewportSize({ width, height });
  await start(page);
  await page.locator('[data-nav="settings"]').click();
  const ids = await page.locator('#v-settings [data-set]').evaluateAll(links => links.map(link => link.dataset.set));
  expect(ids.length).toBeGreaterThan(9);
  for (const id of ids) {
    await page.locator(`#v-settings [data-set="${id}"]`).click();
    await expect.poll(() => pane(page).evaluate(el => {
      const columns = {};
      for (const card of el.querySelectorAll(':scope > .scard')) { const box = card.getBoundingClientRect(); (columns[Math.round(box.x)] ||= []).push(box); }
      return Math.round(Math.max(0, ...Object.values(columns).flatMap(boxes => boxes.sort((a, b) => a.y - b.y).slice(1).map((box, i) => box.y - boxes[i].bottom))));
    }), { message: id }).toBeLessThanOrEqual(20);
  }
});
