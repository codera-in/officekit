import { expect, test } from '@playwright/test';
import { buttonCount, noHorizontalOverflow } from './catalogue-real.mjs';
import { calls, openSettings, pane, startSettings } from './settings-stub.mjs';

// What the parked settings specs held that the live Settings specs do not (legacy/ui-tests/general-settings,
// global-desktop-settings, agent-settings, settings-layout-audit .spec.mjs): a refused permission, the speech model changed from
// Settings, a Mac that has not run setup, an earlier install's setup flag, and a setting opened from search.
// The shell is the stub of settings-stub.mjs; every command is logged.
const granted = { permission: 'granted', message: 'Allowed', input_available: true };
const NATIVE = {
  dictation_model_status: 'fn:(a,w)=>({ model_id: w.__model || "parakeet_v3", state: w.__prep ? "preparing" : (w.__have || ["parakeet_v3", "whisper_small"]).includes(w.__model || "parakeet_v3") ? "ready" : "missing", message: "", progress: w.__prep ? { fraction: 0.4, bytes_downloaded: 60000000, bytes_total: 150000000 } : null })',
  dictation_model_inventory: [{ model_id: 'parakeet_v3', model: 'Parakeet v3', state: 'ready', size_bytes: 587202560 }, { model_id: 'whisper_small', model: 'Whisper Small', state: 'ready', size_bytes: 511705088 }],
  dictation_model_select: 'fn:(a,w)=>{ w.__model = a.modelId; return { model_id: a.modelId, state: ["parakeet_v3", "whisper_small"].includes(a.modelId) ? "ready" : "missing", message: "" }; }',
  dictation_prepare_model: 'fn:(a,w)=>{ w.__prep = true; return new Promise(() => {}); }',
  dictation_microphone_permission: granted, dictation_accessibility_permission: granted,
  dictation_screen_recording_permission: { permission: 'undetermined' }, calendar_permission_status: { permission: 'granted' },
  dictation_hotkey_status: { key: 'right_option', state: 'disabled', custom_binding: null },
  dictation_set_spoken_language: 'fn:a=>a.language',
  speech_coach_status: { settings: { enabled: false, paused: false, context: 'casual', focus: 'pace', targetPaceMin: 120, targetPaceMax: 170, placement: 'bottom_left', overlayVisible: false } },
  raw_audio_status: { count: 0, bytes: 0 },
  crash_restart_status: false, finder_open_in_status: true, quick_controls_status: { desktops: true },
  app_settings_status: 'fn:(a,w)=>w.__app || (w.__app = { setupDone: true, setupVersion: 1, setupCompletedAt: "2026-11-03", modelId: "parakeet_v3" })',
  app_settings_save: 'fn:(a,w)=>{ w.__app = { ...w.__app, ...a.update }; return w.__app; }',
};

const row = (page, id) => pane(page).locator(`[data-perm="${id}"]`);

test('Permissions: a refused microphone opens System Settings instead of asking; an access already allowed has nothing to press', async ({ page }) => {
  const problems = await startSettings(page, { native: { ...NATIVE, dictation_microphone_permission: { permission: 'denied' } } });
  await openSettings(page, 'permissions');
  await expect(row(page, 'microphone')).toContainText('Denied in System Settings');
  await expect(row(page, 'microphone').locator('[data-pgallow]')).toHaveText('Open System Settings');
  await expect(row(page, 'calendar')).toContainText('Allowed');
  await expect(row(page, 'calendar').locator('[data-pgallow]')).toHaveCount(0);
  await expect(row(page, 'accessibility').locator('[data-pgallow]')).toHaveCount(0);
  await expect(row(page, 'screen').locator('[data-pgallow]')).toHaveText('Allow');
  // Allow and Open System Settings are row links: the pane has no counted button.
  expect(await buttonCount(page)).toBe(0);
  await row(page, 'microphone').locator('[data-pgallow]').click();
  await expect.poll(() => calls(page, 'dictation_open_permission_settings')).toEqual([{ kind: 'microphone' }]);
  expect(await calls(page, 'dictation_request_microphone_permission')).toEqual([]);
  // The switch that needs it says where to allow it and cannot be turned on.
  await openSettings(page, 'dictation');
  const sw = pane(page).locator('[data-sk="dict.on"]');
  await expect(sw).toHaveAttribute('aria-disabled', 'true');
  await expect(sw).toContainText('Needs Microphone · allow it in Permissions');
  await sw.click({ force: true });
  expect(await calls(page, 'dictation_hotkey_enable')).toEqual([]);
  expect(problems).toEqual([]);
});

test('Dictation: a model already on this Mac is switched to with no download, and Whisper lets the spoken language be chosen', async ({ page }) => {
  await startSettings(page, { native: NATIVE });
  await openSettings(page, 'dictation');
  const model = pane(page).locator('[data-sk="dict.model"]');
  await expect(model).toHaveValue('parakeet_v3');
  await expect(pane(page).locator('[data-sk="dict.lang"]')).toBeDisabled();
  await model.selectOption('whisper_small');
  await expect.poll(() => calls(page, 'dictation_model_select')).toEqual([{ modelId: 'whisper_small' }]);
  await expect(pane(page).locator('[data-sk="dict.model"]')).toHaveValue('whisper_small');
  await expect(pane(page).locator('.scard', { hasText: 'Speech model' }).locator('.chip-ok').first()).toHaveText('Downloaded');
  expect(await calls(page, 'dictation_prepare_model')).toEqual([]);
  await expect.poll(() => page.evaluate(() => window.__app.modelId)).toBe('whisper_small');
  const lang = pane(page).locator('[data-sk="dict.lang"]');
  await expect(lang).toBeEnabled();
  await lang.selectOption('ta');
  await expect.poll(async () => (await calls(page, 'dictation_set_spoken_language')).at(-1)).toEqual({ language: 'ta' });
  expect(await buttonCount(page)).toBeLessThanOrEqual(3);
});

test('Dictation: a model that is not on this Mac is chosen, downloaded in the background and shown with its progress; the choice is kept', async ({ page }) => {
  await startSettings(page, { native: NATIVE });
  await openSettings(page, 'dictation');
  await pane(page).locator('[data-sk="dict.model"]').selectOption('whisper_medium');
  await expect.poll(() => calls(page, 'dictation_model_select')).toEqual([{ modelId: 'whisper_medium' }]);
  await expect.poll(async () => (await calls(page, 'dictation_prepare_model')).length).toBe(1);
  const card = pane(page).locator('.scard', { hasText: 'Speech model' });
  await expect(card).toContainText('40%');
  await expect(pane(page).locator('[data-sk="dict.model"]')).toHaveValue('whisper_medium');
  await expect.poll(() => page.evaluate(() => window.__app.modelId)).toBe('whisper_medium');
  // Leaving the pane and coming back: still the chosen model, still one download.
  await openSettings(page, 'general');
  await openSettings(page, 'dictation');
  await expect(pane(page).locator('[data-sk="dict.model"]')).toHaveValue('whisper_medium');
  expect(await calls(page, 'dictation_prepare_model')).toHaveLength(1);
  expect(await buttonCount(page)).toBeLessThanOrEqual(3);
});

test('a Mac that has not run setup says so in General and Run setup opens it', async ({ page }) => {
  await startSettings(page, { native: { ...NATIVE, app_settings_status: 'fn:(a,w)=>w.__app || (w.__app = { setupDone: false, setupVersion: 1 })' } });
  await openSettings(page, 'general');
  const setup = pane(page).locator('.srow', { hasText: 'This Mac is not set up yet' });
  await expect(setup).toContainText('The launcher, clipboard, window layouts and speech model are off until you run setup.');
  await expect(setup.locator('[data-act="setup"]')).toHaveText('Run setup');
  expect(await buttonCount(page)).toBeLessThanOrEqual(3);
  await setup.locator('[data-act="setup"]').click();
  await expect(page.locator('#setup.on #pg-st')).toHaveText('What OfficeKit needs, and why');
});

test('the pane last opened is the one Settings opens on after a restart', async ({ page }) => {
  await startSettings(page, { native: NATIVE });
  await openSettings(page, 'clipboard');
  await page.reload();
  await expect(page.locator('#v-start')).toBeVisible();
  await page.locator('[data-nav="settings"]').click();
  await expect(page.locator('#v-settings h1')).toHaveText(/Clipboard/);
  await expect(page.locator('#v-settings [data-set="clipboard"]')).toHaveAttribute('aria-current', 'page');
});

test('a setting opened from search is brought into view and picked out, then the mark goes', async ({ page }) => {
  await startSettings(page, { native: NATIVE });
  await page.keyboard.press('Meta+k');
  await page.locator('#pin').fill('restart after a crash');
  // The setting is the first row, so Return opens it.
  await expect(page.locator('#presults .res').first()).toContainText('Restart after a crash');
  await expect(page.locator('#presults .res').first()).toContainText('Settings › General');
  await page.keyboard.press('Enter');
  await expect(page.locator('#v-settings h1')).toContainText('General');
  const hit = page.locator('#v-settings .ps-hl');
  await expect(hit).toContainText('Restart after a crash');
  await expect(hit).toBeInViewport();
  await expect(page.locator('#v-settings [data-set="general"]')).toHaveAttribute('aria-current', 'page');
  // The keyboard focus goes to the row's control, as on the old page, and is out of the closed search.
  await expect(page.locator('#v-settings [data-sk="gen.crash"]')).toBeFocused();
  await expect(hit).toHaveCount(0, { timeout: 6000 });
});

// Clipboard & snippets and Launcher: this Mac's global desktop settings and clipboard store, as ui-tests/settings-mac-real.spec.mjs stubs them.
const DESK = { enabled: true, openAtLogin: true, snippetsEnabled: false, launcherEnabled: true, launcherShowApps: true, launcherShowTools: false, launcherShowSnippets: true,
  quickCalculator: true, quickUuid: false, quickPassword: true, quickPasswordLength: 24, quickPasswordSymbols: '!?', launcherFilters: { all: { keyCode: 18, modifierMask: 1 } },
  windowsEnabled: true, edgeDrag: false, windowGap: 8, windowSkipApps: [],
  shortcuts: { 'clipboard.history': { keyCode: 9, modifierMask: 10 }, 'snippets.panel': { keyCode: 1, modifierMask: 10 }, 'launcher.open': { keyCode: 49, modifierMask: 3 }, 'window.left-half': { keyCode: 123, modifierMask: 3 } } };
const MAC = {
  dictation_microphone_permission: granted, dictation_accessibility_permission: granted, dictation_screen_recording_permission: granted, calendar_permission_status: granted,
  global_desktop_status: 'fn:(a,w)=>({ available: true, settings: w.__desk, registrationFailures: [], accessibility: "trusted" })',
  // Like src-tauri/src/global_desktop.rs: a filter with no key has its default (⌃1–⌃4), and two filters cannot share one.
  global_desktop_configure: 'fn:(a,w)=>{ const f = a.settings.launcherFilters || {}, keys = ["all", "app", "tool", "snippet"].map((k, i) => JSON.stringify(f[k] || { keyCode: [18, 19, 20, 21][i], modifierMask: 1 })); if (new Set(keys).size !== keys.length) throw "Two launcher filters cannot share the same shortcut."; w.__desk = a.settings; return { available: true, settings: a.settings, registrationFailures: [] }; }',
  quick_controls_status: { desktops: true, clipboardHistory: true, launcher: true },
  list_installed_apps: [{ name: 'Figma', bundleId: 'com.figma.Desktop' }, { name: '1Password 7', bundleId: 'com.agilebits.onepassword7' }, { name: 'Notes', bundleId: 'com.apple.Notes' }],
};
async function startMac(page, store = {}) {
  let py = { capture_enabled: true, expansion_enabled: false, capture_pause: 'off', capture_paused: false, capture_paused_until: null, panel_default_filter: 'text', skip_bundle_ids: ['com.agilebits.onepassword7'], retention_clips: 800, retention_days: 45, ...store };
  const posts = [];
  const problems = await startSettings(page, { native: MAC, api: {
    '/api/clipboard/global-settings': async route => {
      if (route.request().method() === 'POST') { const b = route.request().postDataJSON(); posts.push(b); py = { ...py, ...b };
        if ('capture_pause' in b) Object.assign(py, { capture_paused: b.capture_pause !== 'off', capture_paused_until: b.capture_pause === '1h' ? Math.floor(Date.now() / 1000) + 3600 : null }); }
      await route.fulfill({ json: { settings: py } }); },
    '/api/clipboard/history*': route => route.fulfill({ json: { clips: [{ id: 'c1', content_type: 'text', text_content: 'Invoice 2291 total', source_app: 'Mail', created_at: Date.now() / 1000 }], total: 41 } }),
    '/api/clipboard/snippets*': route => route.fulfill({ json: { snippets: [{ id: 's1', trigger_key: ';hi', title: 'Greeting' }] } }),
  } });
  await page.evaluate(d => { window.__desk = d; }, DESK);
  return { problems, posts };
}

test('Clipboard: pausing shows until when, Resume ends it early, and the saved clips stay; Until I resume has no end time', async ({ page }) => {
  const { posts, problems } = await startMac(page);
  await openSettings(page, 'clipboard');
  const p = pane(page), banner = p.locator('.pg-banner');
  await expect(banner).toHaveCount(0);
  await p.locator('[data-sk="py.capture_pause"][data-sv="1h"]').click();
  await expect.poll(() => posts.at(-1)).toEqual({ capture_pause: '1h' });
  await expect(banner).toContainText(/Capture paused until \d{1,2}:\d\d/);
  await expect(banner).toContainText('Pausing never deletes history.');
  await expect(p).toContainText('Invoice 2291 total');
  expect(await buttonCount(page)).toBeLessThanOrEqual(3);
  await banner.locator('[data-sk="py.resume"]').click();
  await expect.poll(() => posts.at(-1)).toEqual({ capture_pause: 'off' });
  await expect(banner).toHaveCount(0);
  await expect(p.locator('[data-sk="py.capture_pause"][data-sv="off"]')).toHaveAttribute('aria-pressed', 'true');
  await expect(p).toContainText('Invoice 2291 total');
  await p.locator('[data-sk="py.capture_pause"][data-sv="until_resume"]').click();
  await expect.poll(() => posts.at(-1)).toEqual({ capture_pause: 'until_resume' });
  await expect(banner).toContainText('Capture paused');
  await expect(banner).not.toContainText(/\d:\d\d/);
  expect(await buttonCount(page)).toBeLessThanOrEqual(3);
  expect(problems).toEqual([]);
});

test('Clipboard: the panel opens on Text until another filter is chosen, and the apps to skip are saved as they are chosen', async ({ page }) => {
  const { posts } = await startMac(page);
  await openSettings(page, 'clipboard');
  const p = pane(page);
  await expect(p.locator('[data-sk="py.panel_default_filter"][aria-pressed="true"]')).toHaveText('Text');
  await p.locator('[data-sk="py.panel_default_filter"][data-sv="links"]').click();
  await expect.poll(() => posts.at(-1)).toEqual({ panel_default_filter: 'links' });
  await expect(p.locator('[data-sk="py.panel_default_filter"][aria-pressed="true"]')).toHaveText('Links');
  // The skip list opens in place.
  await p.locator('[data-ps-exp="apps"]').click();
  await expect(p.locator('[data-ps-exp="apps"]')).toHaveAttribute('aria-expanded', 'true');
  await expect(p.locator('.pchip')).toHaveText(['1Password 7×']);
  await p.locator('[data-sk="py.skip.open"]').click();
  const box = p.locator('[data-sk="py.skip.new"]'), before = posts.length;
  await box.fill('not a bundle id');
  await p.locator('[data-sk="py.skip.add"]').click();
  await expect(page.locator('#v-settings .sk-status')).toContainText('not a valid app id');
  expect(posts.length).toBe(before);
  await p.locator('[data-sk="py.skip.new"]').fill('com.figma.Desktop');
  await p.locator('[data-sk="py.skip.add"]').click();
  await expect.poll(() => posts.at(-1)).toEqual({ skip_bundle_ids: ['com.agilebits.onepassword7', 'com.figma.Desktop'] });
  await expect(p.locator('.pchip')).toHaveCount(2);
  await expect(p.locator('.pchip').nth(1)).toContainText('Figma');
  await p.locator('[data-sk="py.skip.rm"][data-v="com.agilebits.onepassword7"]').click();
  await expect.poll(() => posts.at(-1)).toEqual({ skip_bundle_ids: ['com.figma.Desktop'] });
  await expect(p.locator('.pchip')).toHaveCount(1);
  // The installed apps are listed to tick, as on the old page, in step with the chips (the search, the order and the
  // keyboard: ui-tests/gaps-keyboard.spec.mjs). Figma is skipped, so it is first.
  const apps = p.locator('[data-sk="py.skip.app"]');
  await expect(apps).toHaveCount(3);
  await expect(apps.first()).toHaveAttribute('aria-label', 'Skip Figma');
  await expect(apps.first()).toHaveAttribute('aria-checked', 'true');
  await p.getByRole('checkbox', { name: 'Skip Notes', exact: true }).click();
  await expect.poll(() => posts.at(-1)).toEqual({ skip_bundle_ids: ['com.figma.Desktop', 'com.apple.Notes'] });
  await expect(p.locator('.pchip')).toHaveCount(2);
  expect(await buttonCount(page)).toBeLessThanOrEqual(3);
});

test('Launcher: a result kind and a quick answer save separately; a filter key is recorded, and one already taken is refused', async ({ page }) => {
  await startMac(page);
  await openSettings(page, 'launcher');
  const p = pane(page), last = async () => (await calls(page, 'global_desktop_configure')).at(-1).settings;
  expect(await buttonCount(page)).toBeLessThanOrEqual(3);
  await p.locator('[data-sk="desk.quickUuid"]').click();
  await expect(p.locator('[data-sk="desk.quickUuid"]')).toHaveAttribute('aria-checked', 'true');
  expect([(await last()).quickUuid, (await last()).launcherShowTools, (await last()).quickCalculator]).toEqual([true, false, true]);
  await p.locator('[data-sk="desk.launcherShowTools"]').click();
  await expect(p.locator('[data-sk="desk.launcherShowTools"]')).toHaveAttribute('aria-checked', 'true');
  expect([(await last()).quickUuid, (await last()).launcherShowTools, (await last()).launcherShowApps]).toEqual([true, true, true]);
  // Filter keys: ⌃1 is All's, so Apps cannot take it; ⌃7 is free.
  await expect(p.locator('[data-sk="sc.launcher.filter.app"]')).toHaveText('⌃2');
  await p.locator('[data-sk="sc.launcher.filter.app"]').click();
  await page.keyboard.press('Control+Digit1');
  await expect(page.locator('#v-settings .sk-status')).toHaveText('Two launcher filters cannot share the same shortcut.');
  await expect(p.locator('[data-sk="sc.launcher.filter.app"]')).toHaveText('⌃2');
  await expect(p.locator('[data-sk="sc.launcher.filter.all"]')).toHaveText('⌃1');
  await p.locator('[data-sk="sc.launcher.filter.app"]').click();
  await page.keyboard.press('Control+Digit7');
  await expect.poll(async () => (await last()).launcherFilters.app).toEqual({ keyCode: 26, modifierMask: 1 });
  await expect(p.locator('[data-sk="sc.launcher.filter.app"]')).toHaveText('⌃7');
});

// AI agents, as ui-tests/settings-agents-real.spec.mjs stubs it, with both agent apps on this Mac.
const HELPER = '/Applications/OfficeKit.app/Contents/Resources/binaries/officekit-media';
const skill = (id, label, state, present = true) => ({ id, label, path: `~/.${id}/skills/officekit/SKILL.md`, present, state });
const AGENTS = {
  agent_helper_status: { available: true, path: HELPER },
  agent_settings_read: 'fn:(a,w)=>({ settings: w.__ag, defaults: { allowed_dirs: ["/Users/me/Documents", "/Users/me/Downloads"], output_dir: "/Users/me/OfficeKit Output" } })',
  agent_settings_write: 'fn:(a,w)=>{ if (w.__agFail) throw w.__agFail; w.__ag = a.settings; return a.settings; }',
  agent_skill_status: 'fn:(a,w)=>({ targets: w.__skills })',
  agent_skill_install: 'fn:(a,w)=>{ w.__skills = w.__skills.map(t => a.targets.includes(t.id) ? { ...t, state: "installed" } : t); return { targets: w.__skills }; }',
  agent_choose_folders: ['/Users/me/Projects', '/Users/me/Documents'],
  agent_reveal_output: null,
};
async function startAgents(page, skills) {
  await page.addInitScript(() => { window.__copied = []; Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText: async t => { window.__copied.push(t); } } }); });
  const problems = await startSettings(page, { native: AGENTS });
  await page.evaluate(s => { window.__ag = { version: 1, tools: ['pdf', 'image', 'calc', 'privacy', 'dev', 'system'] }; window.__skills = s; }, skills);
  await openSettings(page, 'agents');
  return problems;
}

test('AI agents: only the ticked agent gets the skill', async ({ page }) => {
  await startAgents(page, [skill('claude-code', 'Claude Code', 'not-installed'), skill('codex', 'Codex', 'not-installed')]);
  const p = pane(page), target = id => p.locator(`[data-sk="ag.target"][data-v="${id}"]`);
  await expect(target('claude-code')).toHaveAttribute('aria-checked', 'true');
  await expect(target('codex')).toHaveAttribute('aria-checked', 'true');
  await target('claude-code').click();
  await expect(target('claude-code')).toHaveAttribute('aria-checked', 'false');
  expect(await buttonCount(page)).toBeLessThanOrEqual(3);
  await p.locator('[data-sk="ag.install"]').click();
  await expect.poll(() => calls(page, 'agent_skill_install')).toEqual([{ targets: ['codex'] }]);
  await expect(p).toContainText('Skill installed for Codex.');
  await expect(target('codex')).toContainText('Installed');
  await expect(target('claude-code')).toContainText('Not installed');
});

test('AI agents: a skill with another author under the same name is said, cannot be ticked and is never a target', async ({ page }) => {
  await startAgents(page, [skill('claude-code', 'Claude Code', 'not-installed'), skill('codex', 'Codex', 'foreign')]);
  const p = pane(page), target = id => p.locator(`[data-sk="ag.target"][data-v="${id}"]`);
  await expect(target('codex')).toContainText('A different skill already uses this name');
  await expect(target('codex')).toHaveAttribute('aria-disabled', 'true');
  await expect(target('codex')).toHaveAttribute('aria-checked', 'false');
  await target('codex').click({ force: true });
  await expect(target('codex')).toHaveAttribute('aria-checked', 'false');
  await expect(p).toContainText('A skill with another author is never overwritten.');
  await p.locator('[data-sk="ag.install"]').click();
  await expect.poll(() => calls(page, 'agent_skill_install')).toEqual([{ targets: ['claude-code'] }]);
  await expect(target('codex')).toContainText('A different skill already uses this name');
});

test('AI agents: Copy copies the setting of the app that is shown', async ({ page }) => {
  await startAgents(page, [skill('claude-code', 'Claude Code', 'installed'), skill('codex', 'Codex', 'installed')]);
  const p = pane(page), command = `claude mcp add officekit -- '${HELPER}' --agent-mcp`;
  await expect(p.locator('.mcp')).toHaveText(command);
  await expect(p).toContainText('Agent helper found');
  await p.locator('[data-sk="ag.copy"]').click();
  await expect.poll(() => page.evaluate(() => window.__copied)).toEqual([command]);
  await p.locator('[data-mcp="Codex"]').click();
  await expect(p.locator('[data-mcp="Codex"]')).toHaveAttribute('aria-selected', 'true');
  await expect(p.locator('.mcp')).toContainText('[mcp_servers.officekit]');
  await p.locator('[data-sk="ag.copy"]').click();
  await expect.poll(async () => (await page.evaluate(() => window.__copied)).at(-1)).toContain('[mcp_servers.officekit]');
  // (The tabs also move with the arrow keys, as the old ones did: ui-tests/gaps-keyboard.spec.mjs.)
  expect(await buttonCount(page)).toBeLessThanOrEqual(3);
});

test('AI agents: every group off is a choice that saves; a failed save puts the switch back and says why; folders keep the groups', async ({ page }) => {
  await startAgents(page, [skill('claude-code', 'Claude Code', 'installed')]);
  const p = pane(page), group = id => p.locator(`[data-sk="ag.group"][data-v="${id}"]`), saved = async () => (await calls(page, 'agent_settings_write')).at(-1).settings;
  await group('pdf').click();
  await expect(p).toContainText('Saved.');
  expect((await saved()).tools).toEqual(['image', 'calc', 'privacy', 'dev', 'system']);
  for (const id of ['image', 'calc', 'privacy', 'dev']) { await group(id).click(); await expect(group(id)).toHaveAttribute('aria-checked', 'false'); }
  await p.locator('[data-sk="ag.folders"]').click();
  await expect(p).toContainText('Projects, Documents');
  expect(await saved()).toEqual({ version: 1, tools: ['system'], allowed_dirs: ['/Users/me/Projects', '/Users/me/Documents'] });
  await group('system').click();
  await expect(group('system')).toHaveAttribute('aria-checked', 'false');
  expect((await saved()).tools).toEqual([]);
  await page.evaluate(() => { window.__agFail = 'Agent settings could not be saved.'; });
  await group('image').click();
  await expect(p).toContainText('Agent settings could not be saved');
  await expect(group('image')).toHaveAttribute('aria-checked', 'false');
  await p.locator('[data-sk="ag.reveal"]').click();
  await expect.poll(async () => (await calls(page, 'agent_reveal_output')).length).toBe(1);
  expect(await buttonCount(page)).toBeLessThanOrEqual(3);
});

// One line per layout problem in the Settings pane on screen: a row or a card heading wider than its box, a control
// outside its row or over the row's text, a button or select whose label does not fit. Text cut with an ellipsis is meant.
const layoutProblems = page => page.evaluate(() => {
  const paneEl = document.querySelector('#v-settings .settings > div:last-child');
  const shown = el => el.getClientRects().length > 0 && getComputedStyle(el).visibility !== 'hidden';
  const box = el => el.getBoundingClientRect();
  const overlaps = (a, b) => Math.min(a.right, b.right) - Math.max(a.left, b.left) > 1 && Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top) > 1;
  const overflows = el => getComputedStyle(el).textOverflow !== 'ellipsis' && el.scrollWidth > el.clientWidth + 1;
  const name = el => `${el.tagName.toLowerCase()}.${[...el.classList].join('.')} "${(el.textContent || '').trim().replace(/\s+/g, ' ').slice(0, 40)}"`;
  const problems = [];
  for (const row of paneEl.querySelectorAll('.srow')) {
    if (!shown(row)) continue;
    if (overflows(row)) problems.push(`row overflows: ${name(row)}`);
    const copy = row.querySelector(':scope > .t'), rowBox = box(row);
    for (const control of [...row.children].filter(c => c !== copy && shown(c))) {
      if (copy && overlaps(box(copy), box(control))) problems.push(`text overlaps control in ${name(row)}: ${name(control)}`);
      const b = box(control);
      if (b.left < rowBox.left - 1 || b.right > rowBox.right + 1) problems.push(`control leaves its row: ${name(control)}`);
    }
  }
  for (const card of paneEl.querySelectorAll('.scard')) {
    const heading = card.querySelector(':scope > h2');
    if (heading && shown(heading) && overflows(heading)) problems.push(`card heading overflows: ${name(heading)}`);
    const b = box(card), page = box(paneEl);
    if (shown(card) && (b.left < page.left - 1 || b.right > page.right + 1)) problems.push(`card leaves the pane: ${name(card)}`);
  }
  for (const control of paneEl.querySelectorAll('button, select, a.link')) if (shown(control) && overflows(control)) problems.push(`label overflows: ${name(control)}`);
  return problems;
});

test('every Settings pane lays out cleanly: no row, heading or label wider than its box, no control over its row\'s text', async ({ page }) => {
  await page.addInitScript(() => { window.__copied = []; });
  await startSettings(page, { native: { ...NATIVE, ...MAC, ...AGENTS } });
  await page.evaluate(([d, s]) => { window.__desk = d; window.__ag = { version: 1, tools: ['pdf'] }; window.__skills = s; }, [DESK, [skill('claude-code', 'Claude Code', 'outdated'), skill('codex', 'Codex', 'foreign')]]);
  await openSettings(page, 'general');
  const panes = await page.locator('#v-settings [data-set]').evaluateAll(els => [...new Set(els.map(e => e.dataset.set))]);
  expect(panes.length).toBeGreaterThanOrEqual(8);
  const found = [];
  for (const id of panes) {
    await openSettings(page, id);
    for (const line of await layoutProblems(page)) found.push(`${id}: ${line}`);
    expect(await noHorizontalOverflow(page), `${id} scrolls sideways`).toBe(true);
  }
  expect(found).toEqual([]);
  // The check can fail: a link squeezed narrower than its label is reported.
  await openSettings(page, 'general');
  await page.addStyleTag({ content: '#v-settings [data-act="setup"] { display: inline-block !important; white-space: nowrap !important; overflow: hidden !important; width: 20px !important; min-width: 0 !important; max-width: 20px !important; }' });
  expect((await layoutProblems(page)).some(line => line.startsWith('label overflows'))).toBe(true);
});

test('Dictation: with the shortcut on, changing the model turns it off for the change and back on after', async ({ page }) => {
  // Like the shell: the model cannot change while the shortcut is listening.
  await startSettings(page, { native: { ...NATIVE,
    dictation_hotkey_status: 'fn:(a,w)=>({ key: "right_option", state: w.__hot === false ? "disabled" : "ready", custom_binding: null })',
    dictation_hotkey_enable: 'fn:(a,w)=>{ w.__hot = true; return { key: "right_option", state: "ready" }; }',
    dictation_hotkey_disable: 'fn:(a,w)=>{ w.__hot = false; return { key: "right_option", state: "disabled" }; }',
    dictation_model_select: 'fn:(a,w)=>{ if (w.__hot !== false) throw "Disable the Fn shortcut, stop recording, and wait for setup before switching models"; w.__model = a.modelId; return { model_id: a.modelId, state: "ready", message: "" }; }',
  } });
  await openSettings(page, 'dictation');
  await expect(pane(page).locator('[data-sk="dict.on"]')).toHaveAttribute('aria-checked', 'true');
  await pane(page).locator('[data-sk="dict.model"]').selectOption('whisper_small');
  await expect(pane(page)).toContainText('Switched to Whisper Small.');
  const order = await page.evaluate(() => window.__calls.map(c => c.command).filter(c => /dictation_(hotkey_(enable|disable)|model_select)$/.test(c)));
  expect(order).toEqual(['dictation_hotkey_disable', 'dictation_model_select', 'dictation_hotkey_enable']);
  await expect(pane(page).locator('[data-sk="dict.on"]')).toHaveAttribute('aria-checked', 'true');
  await expect(pane(page).locator('[data-sk="dict.model"]')).toHaveValue('whisper_small');
});

test('Windows: Reset to default shortcuts puts the layout keys back and leaves the clipboard and launcher keys alone', async ({ page }) => {
  await startSettings(page, { native: { ...MAC,
    global_desktop_default_shortcuts: { 'window.left-half': { keyCode: 123, modifierMask: 3 }, 'window.center': { keyCode: 8, modifierMask: 3 }, 'launcher.open': { keyCode: 49, modifierMask: 8 } } } });
  await page.evaluate(d => { window.__desk = { ...d, shortcuts: { ...d.shortcuts, 'window.left-half': { keyCode: 37, modifierMask: 3 }, 'window.first-fourth': { keyCode: 18, modifierMask: 3 } } }; }, DESK);
  await openSettings(page, 'windows');
  const p = pane(page);
  await expect(p.locator('.wn-l', { hasText: 'Left half' })).toContainText('⌃⌥L');
  expect(await buttonCount(page)).toBeLessThanOrEqual(3);
  await p.locator('[data-wn="reset"]').click();
  await expect.poll(async () => (await calls(page, 'global_desktop_configure')).at(-1)?.settings.shortcuts).toEqual({
    'clipboard.history': DESK.shortcuts['clipboard.history'], 'snippets.panel': DESK.shortcuts['snippets.panel'], 'launcher.open': DESK.shortcuts['launcher.open'],
    'window.left-half': { keyCode: 123, modifierMask: 3 }, 'window.center': { keyCode: 8, modifierMask: 3 } });
  await expect(p.locator('.wn-l', { hasText: 'Left half' })).toContainText('⌃⌥←');
});
