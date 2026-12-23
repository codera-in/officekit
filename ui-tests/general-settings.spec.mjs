import { expect, test } from '@playwright/test';

// Same native mock as the setup spec, with the saved file and the three permissions the card reads.
async function mockNative(page, overrides = {}) {
  await page.addInitScript(overrides => {
    const state = {
      microphone: 'granted', accessibility: 'denied', screen: 'denied', calendar: 'undetermined',
      model: 'ready', modelId: 'parakeet_v3', hotkey: 'disabled',
      saved: { setupDone: true, setupVersion: 1, setupCompletedAt: '2026-10-23', modelId: 'parakeet_v3' },
      desktop: { enabled: true, openAtLogin: false, windowsEnabled: false },
      ...overrides,
    };
    window.__calls = [];
    window.__state = state;
    window.__TAURI__ = { core: { invoke: async (command, args = {}) => {
      window.__calls.push({ command, args });
      switch (command) {
        case 'officekit_api_token': return 'test-token-with-32-characters-min';
        case 'dictation_microphone_permission': return { permission: state.microphone };
        case 'dictation_accessibility_permission': return { permission: state.accessibility };
        case 'dictation_screen_recording_permission': return { permission: state.screen };
        case 'dictation_request_microphone_permission': if (state.microphone === 'undetermined') state.microphone = 'granted'; return { permission: state.microphone };
        case 'dictation_request_accessibility_permission': state.accessibility = 'granted'; return { permission: 'granted' };
        case 'dictation_request_screen_recording_permission': return { permission: state.screen };
        case 'dictation_open_permission_settings': return null;
        case 'calendar_permission_status': return { permission: state.calendar };
        case 'calendar_permission_request': state.calendar = 'granted'; return { permission: 'granted' };
        case 'dictation_model_status': return { model_id: state.modelId, state: state.model, message: '' };
        case 'dictation_model_select':
          // Like the native side: no switching while the speech to text shortcut is on.
          if (state.modelId !== args.modelId && state.hotkey !== 'disabled') throw 'Disable the Fn shortcut, stop recording, and wait for setup before switching models';
          if (state.modelId !== args.modelId) state.model = state.cached?.includes(args.modelId) ? 'ready' : 'not_installed';
          state.modelId = args.modelId; return { model_id: state.modelId, state: state.model, message: '' };
        case 'dictation_set_spoken_language': state.language = args.language; return args.language;
        case 'dictation_prepare_model':
          if (state.slowDownload) { state.model = 'preparing'; return new Promise(() => {}); }
          state.model = 'ready'; return { model_id: state.modelId, state: 'ready', message: 'Ready' };
        case 'app_settings_status': return state.saved;
        case 'app_settings_save':
          state.saved = { ...state.saved, ...Object.fromEntries(Object.entries(args.update).filter(([, value]) => value !== null && value !== undefined)) };
          if (state.saved.setupDone) state.saved.setupVersion = 1;
          return state.saved;
        case 'dictation_hotkey_status': return { state: state.hotkey };
        case 'dictation_hotkey_enable': state.hotkey = 'ready'; return { state: 'ready' };
        case 'dictation_hotkey_disable': state.hotkey = 'disabled'; return { state: 'disabled' };
        case 'global_desktop_status': return { available: true, settings: state.desktop };
        case 'global_desktop_configure': {
          // The native side refuses unknown fields (deny_unknown_fields), so the mock does too.
          const known = new Set(['enabled', 'openAtLogin', 'windowsEnabled', 'edgeDrag', 'windowGap', 'windowSkipApps']);
          const unknown = Object.keys(args.settings).filter(key => !known.has(key));
          if (unknown.length) throw `unknown field ${unknown[0]}`;
          state.desktop = args.settings; return { available: true, settings: args.settings };
        }
        // Settings › AI agents, so every category renders its normal state (shapes as in agent-settings.spec).
        case 'agent_helper_status': return { available: true, path: '/Applications/OfficeKit.app/Contents/Resources/binaries/officekit-media' };
        case 'agent_settings_read': return { settings: { version: 1 }, defaults: { allowed_dirs: ['/Users/me/Documents'], output_dir: '/Users/me/OfficeKit Output' } };
        case 'agent_skill_status': return { targets: [{ id: 'claude-code', label: 'Claude Code', path: '/Users/me/.claude/skills/officekit/SKILL.md', present: true, state: 'not-installed' }] };
        case 'finder_open_in_status': return state.finder ?? false;
        case 'finder_open_in_set': state.finder = args.enabled; return args.enabled;
        case 'crash_restart_status': return state.crashRestart ?? false;
        case 'crash_restart_set':
          if (state.crashRestartFails) throw 'Could not turn this on: ~/Library/LaunchAgents is not writable. Nothing was changed.';
          state.crashRestart = args.enabled; return args.enabled;
        // Settings › Ergonomics reads and autosaves one snapshot (shape as in ergonomics.spec).
        case 'ergonomics_get_state': return state.ergonomics ?? null;
        case 'ergonomics_update_settings': if (!state.ergonomics) return null; state.ergonomics = { ...state.ergonomics, settings: args.settings }; return state.ergonomics;
        default: return null;
      }
    } } };
  }, overrides);
}

// Settings shows one category at a time (owner, 2026-12-04); each test opens the category it checks.
async function openSettings(page, category = 'general') {
  await page.route('**/api/**', route => {
    const url = new URL(route.request().url());
    return route.continue({
      url: `http://127.0.0.1:${process.env.OFFICEKIT_UI_TEST_API_PORT || '19873'}${url.pathname}${url.search}`,
      headers: { ...route.request().headers(), authorization: `Bearer ${process.env.OFFICEKIT_UI_TEST_TOKEN}` },
    });
  });
  await page.goto('/');
  // Startup can still send the window Home just after load, so open Settings until it stays shown.
  await expect(async () => {
    await page.evaluate(() => switchTab('settings'));
    await expect(page.locator('#tab-settings')).toBeVisible({ timeout: 1000 });
  }).toPass();
  await expect(page.locator('#general-settings')).toContainText('General');
  await showCategory(page, category);
}

async function showCategory(page, category) {
  await page.locator(`#settings-nav [data-settings-category="${category}"]`).click();
  await expect(page.locator(`[data-settings-pane="${category}"]`)).toBeVisible();
}

const pane = (page, category) => page.locator(`[data-settings-pane="${category}"]`);
// AGENTS.md button limit: a counted button is a `.btn` that is not a row action, text link or segment.
const countedButtons = scope => scope.locator('.btn:visible:not(.ok-row-action):not(.ok-text-link):not(.ok-segment)').count();

test('each category shows its own settings: setup in General, model in Dictation, permissions in Permissions', async ({ page }) => {
  await mockNative(page);
  await openSettings(page);
  const general = pane(page, 'general');
  await expect(general).toContainText('Setup done · 23 Oct 2026');
  await expect(general).toContainText('Open at login');
  await expect(general).toContainText('Theme');
  await expect(general.locator('[data-gs-model]')).toHaveCount(0);
  expect(await countedButtons(general)).toBe(0);

  await showCategory(page, 'dictation');
  const dictation = pane(page, 'dictation');
  await expect(dictation.locator('[data-gs-model]')).toHaveValue('parakeet_v3');
  await expect(dictation).toContainText('Downloaded');
  await expect(dictation.locator('input[data-gs-tool="dictation"]')).toHaveCount(1);
  // The setup moved here from Voice Transcription (approved 2026-12-04); the dictionary's Add is its one button.
  expect(await countedButtons(dictation)).toBe(1);
  await expect(dictation.locator('#dictation-dictionary-form button[type="submit"]')).toHaveText('Add');

  await showCategory(page, 'launcher');
  await expect(pane(page, 'launcher').locator('input[data-gs-tool="desktop"]')).toBeChecked();
  expect(await countedButtons(pane(page, 'launcher'))).toBeLessThanOrEqual(3);

  await showCategory(page, 'windows');
  await expect(pane(page, 'windows').locator('input[data-gs-tool="windows"]')).not.toBeChecked();
  expect(await countedButtons(pane(page, 'windows'))).toBe(0);

  await showCategory(page, 'permissions');
  const permissions = pane(page, 'permissions');
  await expect(permissions.locator('[data-gs-permission="microphone"]')).toContainText('Allowed');
  await expect(permissions.locator('[data-gs-permission="microphone"] button')).toHaveCount(0);
  await expect(permissions.locator('[data-gs-permission="accessibility"]')).toContainText('Not allowed');
  await expect(permissions.locator('[data-gs-permission="screen"]')).toContainText('Not allowed');
  await expect(permissions.locator('[data-gs-permission="calendar"]')).toContainText('Not asked yet');
  // Allow is a row action, so the pane adds no counted buttons.
  expect(await countedButtons(permissions)).toBe(0);
  // The category list counts the permissions still needed.
  await expect(page.locator('#settings-nav [data-settings-category="permissions"]')).toContainText('needed');
});

test('General › Appearance sets the theme, the same preference as the ? menu', async ({ page }) => {
  await mockNative(page);
  await openSettings(page);
  const theme = pane(page, 'general').locator('[data-gs-row="theme"]');
  await theme.getByRole('button', { name: 'Dark' }).click();
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
  await expect(theme.getByRole('button', { name: 'Dark' })).toHaveAttribute('aria-pressed', 'true');
  await theme.getByRole('button', { name: 'Follow macOS' }).click();
  await expect(page.locator('html')).toHaveAttribute('data-theme-preference', 'system');
  expect(await page.evaluate(() => window.localStorage.getItem('officekit.theme'))).toBeNull();
});

test('Finder: Open in OfficeKit is a General switch that installs and removes the Quick Action', async ({ page }) => {
  await mockNative(page);
  await openSettings(page);
  const card = pane(page, 'general');
  const finder = card.locator('input[data-gs-tool="finder"]');
  await expect(card).toContainText('Open in OfficeKit');
  await expect(finder).not.toBeChecked();
  await finder.check();
  await expect(finder).toBeChecked();
  await finder.uncheck();
  await expect(finder).not.toBeChecked();
  const calls = (await page.evaluate(() => window.__calls)).filter(call => call.command === 'finder_open_in_set');
  expect(calls.map(call => call.args)).toEqual([{ enabled: true }, { enabled: false }]);
  expect(await countedButtons(card)).toBe(0);
});

test('Restart after a crash is an off-by-default switch under Open at login and adds no button', async ({ page }) => {
  await mockNative(page);
  await openSettings(page);
  const card = pane(page, 'general');
  const restart = card.locator('input[data-gs-tool="crash_restart"]');
  await expect(card).toContainText('Restart after a crash');
  await expect(card).toContainText('Quitting normally does not restart it.');
  await expect(restart).not.toBeChecked();
  await restart.check();
  await expect(restart).toBeChecked();
  await restart.uncheck();
  await expect(restart).not.toBeChecked();
  const calls = (await page.evaluate(() => window.__calls)).filter(call => call.command === 'crash_restart_set');
  expect(calls.map(call => call.args)).toEqual([{ enabled: true }, { enabled: false }]);
  expect(await countedButtons(card)).toBe(0);
});

test('a failed Restart after a crash change stays off and says why on its own row', async ({ page }) => {
  await mockNative(page, { crashRestartFails: true });
  await openSettings(page);
  const card = pane(page, 'general');
  const restart = card.locator('input[data-gs-tool="crash_restart"]');
  await restart.click(); // check() would retry forever: the page puts the switch back off when the change fails
  await expect(card).toContainText('Could not turn this on: ~/Library/LaunchAgents is not writable. Nothing was changed.');
  await expect(restart).not.toBeChecked();
});

test('Allow asks macOS and the row turns into Allowed', async ({ page }) => {
  await mockNative(page);
  await openSettings(page, 'permissions');
  const row = page.locator('[data-gs-permission="accessibility"]');
  await row.getByRole('button', { name: 'Allow' }).click();
  await expect(row).toContainText('Allowed');
  await expect(row.getByRole('button')).toHaveCount(0);
  expect((await page.evaluate(() => window.__calls)).some(call => call.command === 'dictation_request_accessibility_permission')).toBe(true);
});

test('Calendar reads its real status and Allow asks macOS', async ({ page }) => {
  await mockNative(page);
  await openSettings(page, 'permissions');
  const row = page.locator('[data-gs-permission="calendar"]');
  await row.getByRole('button', { name: 'Allow' }).click();
  await expect(row).toContainText('Allowed');
  await expect(row.getByRole('button')).toHaveCount(0);
});

test('a Calendar permission already allowed shows Allowed with no button', async ({ page }) => {
  await mockNative(page, { calendar: 'granted' });
  await openSettings(page, 'permissions');
  const row = page.locator('[data-gs-permission="calendar"]');
  await expect(row).toContainText('Allowed');
  await expect(row.getByRole('button')).toHaveCount(0);
});

test('a denied microphone offers Open System Settings instead of Allow', async ({ page }) => {
  await mockNative(page, { microphone: 'denied' });
  await openSettings(page, 'permissions');
  const row = page.locator('[data-gs-permission="microphone"]');
  await expect(row).toContainText('Denied in System Settings');
  await row.getByRole('button', { name: 'Open System Settings' }).click();
  expect(await page.evaluate(() => window.__calls)).toContainEqual({ command: 'dictation_open_permission_settings', args: { kind: 'microphone' } });
});

test('switches are saved at once in their own categories and blocked until their access is allowed', async ({ page }) => {
  await mockNative(page, { accessibility: 'granted' });
  await openSettings(page, 'windows');
  const windows = page.locator('input[data-gs-tool="windows"]');
  await windows.check();
  await expect(windows).toBeChecked();
  expect(await page.evaluate(() => window.__state.desktop.windowsEnabled)).toBe(true);
  await showCategory(page, 'dictation');
  await page.locator('input[data-gs-tool="dictation"]').check();
  expect(await page.evaluate(() => window.__state.hotkey)).toBe('ready');
  await showCategory(page, 'general');
  const login = page.locator('input[data-gs-tool="login"]');
  await login.check();
  await expect(login).toBeChecked();
  expect(await page.evaluate(() => window.__state.desktop)).toMatchObject({ windowsEnabled: true, openAtLogin: true });
  await expect(page.locator('#general-settings .ok-setup-status')).toHaveText('');
});

test('the shortcut keys shown are the saved ones', async ({ page }) => {
  await mockNative(page, { accessibility: 'granted', desktop: {
    enabled: true, openAtLogin: false, windowsEnabled: true,
    shortcuts: { 'launcher.open': { keyCode: 49, modifierMask: 8 }, 'clipboard.history': { keyCode: 9, modifierMask: 10 }, 'window.left-half': { keyCode: 123, modifierMask: 3 } },
  } });
  await openSettings(page, 'launcher');
  const row = page.locator('.ok-gs-row', { has: page.locator('input[data-gs-tool="desktop"]') });
  await expect(row.locator('.ok-setup-key')).toHaveText('⌘Space · ⌥⌘V');
  await showCategory(page, 'windows');
  await expect(page.locator('.ok-gs-row', { has: page.locator('input[data-gs-tool="windows"]') }).locator('.ok-setup-key')).toHaveText('⌃⌥←');
});

test('a Mac with Window layouts already on shows the switch on', async ({ page }) => {
  await mockNative(page, { accessibility: 'granted', desktop: { enabled: true, openAtLogin: true, windowsEnabled: true } });
  await openSettings(page, 'windows');
  await expect(page.locator('input[data-gs-tool="windows"]')).toBeChecked();
  await showCategory(page, 'general');
  await expect(page.locator('input[data-gs-tool="login"]')).toBeChecked();
});

test('Window layouts links to the Window layout card in the same pane, where its shortcuts are set', async ({ page }) => {
  await mockNative(page, { accessibility: 'granted' });
  await openSettings(page, 'windows');
  await expect(page.locator('[data-gs-configure]:visible')).toHaveCount(1);
  await page.locator('[data-gs-configure="windows"]').click();
  await expect(page.locator('#officekit-window-snap')).toBeVisible();
});

test('a switch whose access is missing is disabled and says where to allow it', async ({ page }) => {
  await mockNative(page);
  await openSettings(page, 'windows');
  const windows = page.locator('input[data-gs-tool="windows"]');
  await expect(windows).toBeDisabled();
  await expect(pane(page, 'windows')).toContainText('Needs Accessibility · allow it in Permissions');
});

test('changing the model downloads it in the background and keeps the choice', async ({ page }) => {
  await mockNative(page);
  await openSettings(page, 'dictation');
  await page.locator('[data-gs-model]').selectOption('whisper_small');
  await expect.poll(() => page.evaluate(() => window.__state.modelId)).toBe('whisper_small');
  expect(await page.evaluate(() => window.__state.saved.modelId)).toBe('whisper_small');
  expect((await page.evaluate(() => window.__calls)).some(call => call.command === 'dictation_prepare_model')).toBe(true);
  await expect(page.locator('[data-gs-model-status]')).toContainText('Whisper Small is ready.');
  await expect(pane(page, 'dictation')).toContainText('Downloaded');
});

test('after a switch to Whisper the spoken language can be chosen and the details follow', async ({ page }) => {
  await mockNative(page);
  await openSettings(page, 'dictation');
  const language = page.locator('#dictation-spoken-language');
  await expect(language).toBeDisabled();
  await page.locator('[data-gs-model]').selectOption('whisper_medium');
  await expect(page.locator('[data-gs-model-status]')).toContainText('Whisper Medium is ready.');
  await expect(language).toBeEnabled();
  await expect(page.locator('#dictation-model-support')).toContainText('Tamil included');
  await language.selectOption('ta');
  await expect.poll(() => page.evaluate(() => window.__state.language)).toBe('ta');
  await expect(language).toHaveValue('ta');
});

test('a model already on this Mac switches with no download', async ({ page }) => {
  await mockNative(page, { cached: ['whisper_small'] });
  await openSettings(page, 'dictation');
  await page.locator('[data-gs-model]').selectOption('whisper_small');
  await expect(page.locator('[data-gs-model-status]')).toContainText('Switched to Whisper Small.');
  expect((await page.evaluate(() => window.__calls)).some(call => call.command === 'dictation_prepare_model')).toBe(false);
});

test('switching the model turns the shortcut off for the change and back on after', async ({ page }) => {
  await mockNative(page, { hotkey: 'ready' });
  await openSettings(page, 'dictation');
  await page.locator('[data-gs-model]').selectOption('whisper_small');
  await expect(page.locator('[data-gs-model-status]')).toContainText('Whisper Small is ready.');
  expect(await page.evaluate(() => window.__state.modelId)).toBe('whisper_small');
  expect(await page.evaluate(() => window.__state.hotkey)).toBe('ready');
});

test('a slow download shows its progress in the model row and can be left running', async ({ page }) => {
  await mockNative(page, { slowDownload: true });
  await openSettings(page, 'dictation');
  await page.locator('[data-gs-model]').selectOption('whisper_small');
  await expect(pane(page, 'dictation')).toContainText('Downloading');
  await expect(page.locator('[data-gs-model]')).toBeDisabled();
});

test('a model that is not on this Mac offers Download', async ({ page }) => {
  await mockNative(page, { model: 'not_installed' });
  await openSettings(page, 'dictation');
  await page.locator('[data-gs-download]').click();
  await expect(page.locator('[data-gs-model-status]')).toContainText('is ready.');
  await expect(page.locator('[data-gs-download]')).toHaveCount(0);
});

test('a Mac that has not run setup says so and offers to run it', async ({ page }) => {
  await mockNative(page, { saved: { setupDone: false, setupVersion: 0 }, model: 'not_installed' });
  await openSettings(page);
  const card = pane(page, 'general');
  await expect(card).toContainText('Setup not done');
  await expect(card).toContainText('This Mac is not set up yet');
  await card.getByRole('link', { name: 'Run setup' }).click();
  await expect(page.locator('#officekit-setup')).toBeVisible();
});

test('every category stays within the three-button limit, and the list groups OfficeKit and Mac features', async ({ page }) => {
  await mockNative(page, { accessibility: 'granted' });
  await openSettings(page);
  const nav = page.locator('#settings-nav');
  await expect(nav).toContainText('OfficeKit');
  await expect(nav).toContainText('Mac features');
  const ids = await nav.locator('[data-settings-category]').evaluateAll(links => links.map(link => link.dataset.settingsCategory));
  expect(ids).toEqual(['general', 'storage', 'permissions', 'agents', 'clipboard', 'launcher', 'screenshots', 'dictation', 'windows', 'ergonomics']);
  const shots = process.env.OFFICEKIT_SHOTS_DIR;
  for (const id of ids) {
    await showCategory(page, id);
    // Only the chosen category is on screen.
    await expect(page.locator('[data-settings-pane]:visible')).toHaveCount(1);
    const counted = await pane(page, id).locator('.btn:visible:not(.ok-row-action):not(.ok-text-link):not(.ok-segment)').allTextContents();
    expect(counted.length, `${id} buttons: ${counted.map(text => text.trim()).join(' | ')}`).toBeLessThanOrEqual(3);
    if (shots) await page.screenshot({ path: `${shots}/settings-${id}.png`, fullPage: false });
  }
});

// Item 4: one settings list for ⌘K, the catalogue and the launcher; every settings control must be in it.
test('every settings control on screen is covered by an entry in the shared settings list', async ({ page }) => {
  await mockNative(page, { accessibility: 'granted' });
  await openSettings(page);
  const ids = await page.locator('#settings-nav [data-settings-category]').evaluateAll(links => links.map(link => link.dataset.settingsCategory));
  for (const id of ids) {
    await showCategory(page, id);
    const missing = await page.evaluate(category => {
      const pane = document.querySelector(`[data-settings-pane="${category}"]`);
      const entries = window.OFFICEKIT_SETTINGS_INDEX.settings.filter(entry => entry.category === category)
        .map(entry => pane.querySelector(entry.selector)).filter(Boolean);
      const ROW = '.ok-gs-row, [data-cb-row], label, fieldset, details, [role="group"]';
      const controls = [...pane.querySelectorAll('input:not([type="radio"]):not([type="search"]):not([type="hidden"]), select, textarea, button[data-global-action]')]
        .filter(control => control.checkVisibility() && !control.closest('#clipboard-recent-list, #clipboard-snippet-list, [data-settings-duplicate]'));
      // Covered when an entry points at the control, inside it, or anywhere in a row that holds it.
      const rows = control => {
        const found = [];
        for (let node = control.closest(ROW); node && pane.contains(node) && node !== pane; node = node.parentElement?.closest(ROW)) found.push(node);
        return found;
      };
      return controls.filter(control => !entries.some(element => element === control || element.contains(control) || rows(control).some(row => row.contains(element))))
        .map(control => control.id || control.getAttribute('aria-label') || control.outerHTML.slice(0, 80));
    }, id);
    expect(missing, `${id}: controls with no settings-list entry`).toEqual([]);
  }
});

test('⌘K finds a setting by its extra words and Enter opens Settings at that row', async ({ page }) => {
  await mockNative(page, { accessibility: 'granted' });
  await openSettings(page);
  await page.evaluate(() => openGlobalSearchModal());
  await page.locator('#global-search-input').fill('whitespace');
  const results = page.locator('#search-results-list');
  const row = results.locator('[data-search-setting="clipboard.trim"]');
  await expect(row).toContainText('Trim copied text');
  await expect(row).toContainText('Clipboard & snippets');
  // Settings come before tools, and the results add no counted buttons.
  expect(await results.locator('.btn:visible').count()).toBe(0);
  const shots = process.env.OFFICEKIT_SHOTS_DIR;
  if (shots) await page.screenshot({ path: `${shots}/search-whitespace.png` });
  await page.locator('#global-search-input').press('Enter');
  await expect(page.locator('#search-modal')).toBeHidden();
  await expect(pane(page, 'clipboard')).toBeVisible();
  await expect(page.locator('#settings-nav [data-settings-category="clipboard"]')).toHaveAttribute('aria-current', 'page');
});

test('⌘K lists Mac features, then four settings and "Show all", then tools', async ({ page }) => {
  await mockNative(page, { accessibility: 'granted' });
  await openSettings(page);
  await page.evaluate(() => openGlobalSearchModal());
  await page.locator('#global-search-input').fill('clipboard');
  const results = page.locator('#search-results-list');
  await expect(results.locator('[data-search-feature="clipboard"]')).toContainText('Mac feature');
  await expect(results.locator('[data-search-setting]')).toHaveCount(4);
  const titles = await results.locator('.ok-search-group__title').allTextContents();
  expect(titles.slice(0, 2)).toEqual(['Mac features', 'Settings']);
  const more = results.locator('[data-search-all-settings]');
  await expect(more).toHaveText(/Show all \d+ settings/);
  const shots = process.env.OFFICEKIT_SHOTS_DIR;
  if (shots) await page.screenshot({ path: `${shots}/search-clipboard.png` });
  await more.click();
  expect(await results.locator('[data-search-setting]').count()).toBeGreaterThan(4);
  await expect(more).toHaveCount(0);
  // Arrow keys reach the setting rows from the search box.
  await page.locator('#global-search-input').press('ArrowDown');
  await expect(results.locator('[data-search-feature="clipboard"]')).toBeFocused();
  await page.keyboard.press('ArrowDown');
  await expect(results.locator('[data-search-setting]').first()).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(page.locator('#search-modal')).toBeHidden();
});

test('the tool catalogue labels Mac features and its search lists matching settings first', async ({ page }) => {
  await mockNative(page, { accessibility: 'granted' });
  await openSettings(page);
  await page.evaluate(() => switchTab('tools'));
  const card = page.locator('[data-card-tool="global_launcher"]');
  await expect(card).toContainText('Mac feature · opens in Settings');
  await expect(card.locator('[data-open-tool]').last()).toContainText(/Open in Settings|Launcher/);
  // The catalogue's own search box is visually hidden (⌘K is the visible search); type into it from script.
  await page.evaluate(() => {
    const search = document.getElementById('tool-gallery-search');
    search.value = 'window';
    search.dispatchEvent(new Event('input', { bubbles: true }));
  });
  const settings = page.locator('#tool-gallery-results .ok-gallery-settings');
  await expect(settings.locator('[data-search-feature="windows"]')).toBeVisible();
  await expect(settings.locator('[data-search-setting="windows.layouts"]')).toBeVisible();
  const shots = process.env.OFFICEKIT_SHOTS_DIR;
  if (shots) await page.screenshot({ path: `${shots}/catalogue-window.png` });
  await settings.locator('[data-search-setting="windows.layouts"]').click();
  await expect(pane(page, 'windows')).toBeVisible();
});

test('the last category opened is remembered, and a removed page opens its category', async ({ page }) => {
  await mockNative(page);
  await openSettings(page, 'clipboard');
  await page.reload();
  await page.evaluate(() => switchTab('settings'));
  await expect(pane(page, 'clipboard')).toBeVisible();
  await expect(page.locator('#settings-nav [data-settings-category="clipboard"]')).toHaveAttribute('aria-current', 'page');
  await page.evaluate(() => switchTab('global-launcher'));
  await expect(pane(page, 'launcher')).toBeVisible();
  await page.evaluate(() => switchTab('ergonomics'));
  await expect(pane(page, 'ergonomics')).toBeVisible();
});

test('opening Settings at a row scrolls to it, highlights it and focuses its control', async ({ page }) => {
  await mockNative(page);
  await openSettings(page);
  await page.evaluate(() => window.officekitOpenSettings('general', 'input[data-gs-tool="crash_restart"]'));
  const row = pane(page, 'general').locator('.ok-gs-row', { has: page.locator('input[data-gs-tool="crash_restart"]') });
  await expect(row).toHaveClass(/ok-settings-highlight/);
  await expect(page.locator('input[data-gs-tool="crash_restart"]')).toBeFocused();
  await expect(row).not.toHaveClass(/ok-settings-highlight/, { timeout: 4000 });
});

// UI item 18: Settings › Ergonomics is one autosaving page; the five reminder entries are search entries only.
const ergonomicsState = () => {
  const reminder = (enabled, intervalMinutes, durationSeconds) => ({ enabled, intervalMinutes, durationSeconds, snoozeMinutes: 5 });
  return {
    settings: { version: 1, corner: 'bottom-right', reducedMotion: false, quietHours: { enabled: true, startMinutes: 1320, endMinutes: 480 },
      breaks: reminder(true, 50, 300), eyes: reminder(true, 20, 20), water: reminder(true, 60, 0),
      posture: { enabled: false, dwellSeconds: 30, cooldownMinutes: 5, snoozeMinutes: 5 },
      meetings: { enabled: false, allCalendars: true, calendarIds: [], offerRecording: false }, quickControlsPaused: false },
    activitySupported: true, pausedRemainingSeconds: null,
    nextDue: [{ kind: 'break', seconds: 2040 }, { kind: 'eyes', seconds: 700 }, { kind: 'water', seconds: 2460 }, { kind: 'posture', seconds: null }],
    prompt: null, motion: { status: 'disabled', calibrated: false, relativePitchDegrees: null, relativeRollDegrees: null, stable: false }, error: null,
    calendar: { status: 'disabled', calendars: [], selectedEvent: null, preview: false },
  };
};

test('Settings › Ergonomics has a status line, one row per reminder and no counted buttons', async ({ page }) => {
  await mockNative(page, { accessibility: 'granted', ergonomics: ergonomicsState() });
  await openSettings(page, 'ergonomics');
  const ergonomics = pane(page, 'ergonomics');
  await expect(ergonomics.locator('#ergonomics-now-text')).toHaveText('On · Rest your eyes in 12 min · Move & stretch in 34 min · Have some water in 41 min · active time only');
  // A change saves itself through the native settings command.
  await ergonomics.locator('[data-setting="water.intervalMinutes"]').selectOption('90');
  await expect.poll(() => page.evaluate(() => window.__state.ergonomics.settings.water.intervalMinutes)).toBe(90);
  await ergonomics.locator('[data-setting="water.intervalMinutes"]').selectOption('60');
  await expect.poll(() => page.evaluate(() => window.__state.ergonomics.settings.water.intervalMinutes)).toBe(60);
  await expect(ergonomics.getByRole('button', { name: 'Pause ▾' })).toHaveCount(1);
  await expect(ergonomics.getByRole('button', { name: 'Try one now' })).toBeVisible();
  await expect(ergonomics.getByRole('button', { name: 'Save settings' })).toHaveCount(0);
  for (const row of ['eyes', 'break', 'water', 'posture', 'meeting', 'quiet', 'corner', 'motion']) await expect(ergonomics.locator(`#ergonomics-row-${row}`)).toBeVisible();
  expect(await countedButtons(ergonomics)).toBe(0);
  const shots = process.env.OFFICEKIT_SHOTS_DIR;
  if (shots) {
    await ergonomics.locator('#ergonomics-pause').click();
    await page.screenshot({ path: `${shots}/ergonomics-pause-menu.png` });
    await page.keyboard.press('Escape');
    for (const theme of ['light', 'dark']) {
      await page.evaluate(value => document.documentElement.setAttribute('data-theme', value), theme);
      await page.evaluate(() => { document.getElementById('app-main').scrollTop = 0; });
      await page.screenshot({ path: `${shots}/ergonomics-${theme}-top.png` });
      await page.evaluate(() => { const main = document.getElementById('app-main'); main.scrollTop = main.scrollHeight; });
      await page.screenshot({ path: `${shots}/ergonomics-${theme}-bottom.png` });
    }
  }
});

test('each ergonomics catalogue entry opens Settings at its own row, and browsing the catalogue leaves them out', async ({ page }) => {
  await mockNative(page, { accessibility: 'granted' });
  await openSettings(page);
  for (const [id, row] of [['ergonomics_break', 'break'], ['ergonomics_eyes', 'eyes'], ['ergonomics_water', 'water'], ['ergonomics_posture', 'posture'], ['meeting_countdown', 'meeting']]) {
    await page.evaluate(() => switchTab('tools'));
    expect(await page.evaluate(toolId => selectSearchTool(toolId), id), id).not.toBe(false);
    await expect(pane(page, 'ergonomics')).toBeVisible();
    await expect(page.locator(`#ergonomics-row-${row}`), id).toHaveClass(/ok-settings-highlight/);
  }
  // ⌘K finds a reminder by its words and Enter lands on its row.
  await page.evaluate(() => openGlobalSearchModal());
  await page.locator('#global-search-input').fill('drink water');
  const results = page.locator('#search-results-list');
  await expect(results.locator('[data-tool-id="ergonomics_water"]')).toBeVisible();
  await results.locator('[data-tool-id="ergonomics_water"]').click();
  await expect(page.locator('#search-modal')).toBeHidden();
  await expect(page.locator('#ergonomics-row-water')).toHaveClass(/ok-settings-highlight/);
  // A setting result for a reminder lands on its switch.
  await page.evaluate(() => openGlobalSearchModal());
  await page.locator('#global-search-input').fill('eye rest');
  await results.locator('[data-search-setting="ergonomics.eyes"]').click();
  await expect(page.locator('#ergonomics-row-eyes')).toHaveClass(/ok-settings-highlight/);
  await expect(page.locator('[data-setting="eyes.enabled"]')).toBeFocused();
  // Browsing the catalogue: no Ergonomics category and no reminder cards; searching it still finds them.
  await page.evaluate(() => switchTab('tools'));
  await expect(page.locator('#tool-gallery-results [data-card-tool]').first()).toBeVisible();
  await expect(page.locator('#tool-gallery-results [data-card-tool^="ergonomics_"], #tool-gallery-results [data-card-tool="meeting_countdown"]')).toHaveCount(0);
  expect((await page.locator('#tool-gallery-category option').allTextContents()).some(text => text.startsWith('Ergonomics'))).toBe(false);
  await page.evaluate(() => {
    const search = document.getElementById('tool-gallery-search');
    search.value = 'drink water';
    search.dispatchEvent(new Event('input', { bubbles: true }));
  });
  await expect(page.locator('#tool-gallery-results [data-card-tool="ergonomics_water"]')).toBeVisible();
  await expect(page.locator('#tool-gallery-results [data-card-tool="ergonomics_water"]')).toContainText('Mac feature · opens in Settings');
});

test('first time is decided from the saved file, and an earlier install carries over once', async ({ page }) => {
  await mockNative(page, { saved: { setupDone: false, setupVersion: 0 } });
  await page.goto('/');
  expect(await page.evaluate(() => window.officekitSetup.isDone())).toBe(false);
  await page.evaluate(() => window.localStorage.setItem('officekit.setup.done_v1', 'true'));
  expect(await page.evaluate(() => window.officekitSetup.isDone())).toBe(true);
  expect(await page.evaluate(() => window.__state.saved.setupDone)).toBe(true);
  await page.evaluate(() => window.localStorage.removeItem('officekit.setup.done_v1'));
  expect(await page.evaluate(() => window.officekitSetup.isDone())).toBe(true);
});
