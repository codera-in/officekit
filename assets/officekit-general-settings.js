(function (global) {
  'use strict';

  // The General, Permissions, Launcher, Dictation and Windows & desktops panes of Settings. It reads what the
  // app already owns (desktop settings, the dictation shortcut, macOS permissions) plus the small saved file
  // that setup writes; it copies nothing.
  const ROOT_ID = 'general-settings';
  const POLL_MS = 2000;

  const invoke = () => global.__TAURI__?.core?.invoke;
  const setup = () => global.officekitSetup;
  const escapeText = value => String(value).replace(/[&<>"']/g, ch => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[ch]);

  const state = { desktops: null, finder: null, crashRestart: null, crashRestartError: '', saved: null, desktop: null, model: null, shortcut: 'disabled', message: '', timer: null, modelMessage: '', modelError: false, modelTimer: null, resumeShortcut: false };

  async function call(command, args) {
    if (!invoke()) return null;
    try { return await invoke()(command, args); } catch (_) { return null; }
  }

  async function load() {
    const [saved, tools, model, finder, crashRestart, quick] = await Promise.all([setup().readSaved(), setup().readTools(), call('dictation_model_status'), call('finder_open_in_status'), call('crash_restart_status'), call('quick_controls_status')]);
    await setup().refreshAccess();
    state.desktops = typeof quick?.desktops === 'boolean' ? quick.desktops : null;
    state.finder = typeof finder === 'boolean' ? finder : null;
    state.crashRestart = typeof crashRestart === 'boolean' ? crashRestart : null;
    state.saved = saved;
    state.tools = tools;
    state.desktop = tools.settings ? { settings: tools.settings } : null;
    state.model = model;
    state.shortcut = tools.hotkeyState;
    render();
  }

  function dateText(iso) {
    const date = new Date(`${iso}T00:00:00`);
    if (Number.isNaN(date.getTime())) return '';
    return date.toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' });
  }

  function modelRow() {
    const models = setup().MODELS;
    const id = state.model?.model_id || state.saved?.modelId || 'parakeet_v3';
    const current = models.find(model => model.id === id) || models[0];
    const summary = setup().modelSummary(state.model);
    const failed = state.model?.state === 'failed';
    const title = current.size ? `${current.label} · ${current.size}` : current.label;
    const options = models.map(model => `<option value="${model.id}"${model.id === current.id ? ' selected' : ''}>${escapeText(model.size ? `${model.label} · ${model.size}` : model.label)}</option>`).join('');
    const chip = summary.ready ? '<span class="ok-setup-chip ok">Downloaded</span>'
      : summary.busy ? `<span class="ok-setup-chip warn">Downloading${summary.fraction === null ? '…' : ` ${summary.fraction}%`}</span>`
        : `<span class="ok-setup-chip warn">${failed ? 'Download failed' : 'Not downloaded'}</span>`;
    const download = !summary.ready && !summary.busy ? '<button type="button" class="btn btn-sm ok-row-action" data-gs-download>Download</button>' : '';
    const bar = summary.busy ? `<div class="ok-setup-bar" role="progressbar" aria-label="Speech model download" aria-valuemin="0" aria-valuemax="100" aria-valuenow="${summary.fraction ?? 0}"><b style="width:${summary.fraction ?? 0}%"></b></div>` : '';
    const line = state.modelMessage || (summary.busy ? `${summary.text} It keeps going if you leave this page.` : (failed ? state.model.message : ''));
    return `<div class="ok-gs-row ok-gs-model"><span class="ok-setup-copy"><strong>${escapeText(title)}</strong><small>${escapeText(current.note)}</small></span>
      <select class="select select-sm" data-gs-model aria-label="Speech model"${summary.busy ? ' disabled' : ''}>${options}</select>
      ${chip}${download}</div>${line ? `<p class="ok-setup-status ${failed || state.modelError ? 'warn' : ''}" role="status" aria-live="polite" data-gs-model-status>${escapeText(line)}</p>` : ''}${bar}`;
  }

  // The settings come over the wire in camelCase (windowsEnabled, openAtLogin); anything else is refused by the native side.
  const DESKTOP_KEYS = { desktop: 'enabled', windows: 'windowsEnabled', login: 'openAtLogin' };

  // Each tool links to where its details are set: shortcuts, gap and edge snapping, panels and keys.
  function toolRow(id, label, note, key, checked, needs, configure, failed = false) {
    const blocked = (needs && setup().accessAction(needs) !== null) || failed;
    const warning = blocked && !failed ? `Needs ${setup().PERMISSIONS.find(permission => permission.id === needs).label} · allow it in Permissions` : note;
    const link = configure ? `<a href="#" class="ok-gs-link" data-gs-configure="${id}" aria-label="Configure ${escapeText(label)}">Configure</a>` : '';
    return `<div class="ok-gs-row"><label class="ok-gs-tool"><span class="ok-setup-copy"><strong>${escapeText(label)}</strong><small class="${blocked ? 'warn' : ''}">${escapeText(warning)}</small></span>${key ? `<span class="ok-setup-key">${escapeText(key)}</span>` : ''}<input class="toggle" type="checkbox" data-gs-tool="${id}" aria-label="${escapeText(label)}"${checked ? ' checked' : ''}${blocked && !checked ? ' disabled' : ''}></label>${link}</div>`;
  }

  // Switches and shortcut keys come from the same read as setup (setup().readTools), so every place shows the
  // same state and the same keys. Since the Settings regroup (2026-12-04) each switch sits in its own category.
  const NOT_IN_BROWSER = '<p class="ok-setup-fine">Available in the OfficeKit desktop app.</p>';

  function launcherRows() {
    const tools = state.tools;
    if (!tools?.settings) return NOT_IN_BROWSER;
    // The same switch as "Use OfficeKit from any app" in Clipboard & snippets: the launcher needs it on.
    // One switch covers the launcher and clipboard history, so the row shows both keys (setup lists them apart).
    const keys = [tools.keys.desktop, tools.keys.clipboard].filter(Boolean).join(' · ');
    return toolRow('desktop', 'Use OfficeKit from any app', 'Turns on the launcher, clipboard history and snippets', keys, tools.on.desktop, 'accessibility', false);
  }

  function windowsRows() {
    const tools = state.tools;
    if (!tools?.settings) return NOT_IN_BROWSER;
    const desktops = state.desktops === null ? ''
      : toolRow('desktops', 'Desktops in the menu bar', 'Name your desktops and go to any of them, including full-screen apps', '', state.desktops, null, false);
    return toolRow('windows', 'Window layouts', 'Halves, corners, maximize · shortcuts are in the Window layout menu', tools.keys.windows, tools.on.windows, 'accessibility', true) + desktops;
  }

  function dictationRows() {
    const tools = state.tools;
    const waiting = tools?.pending ? 'Turns on when the speech model is ready' : 'Hold a key to dictate anywhere';
    const shortcut = tools?.settings ? toolRow('dictation', 'Speech to text shortcut', waiting, tools.keys.dictation, tools.on.dictation, 'microphone', false) : NOT_IN_BROWSER;
    return `${shortcut}<div class="ok-gs-sub">Speech model</div>${modelRow()}`;
  }

  // Appearance is the same preference as the ? menu's Appearance: light, dark or follow macOS.
  function appearanceRow() {
    const current = global.document.documentElement.dataset.themePreference || 'system';
    const option = (value, label) => `<button type="button" class="ok-segment" data-gs-theme="${value}" aria-pressed="${current === value}">${label}</button>`;
    return `<div class="ok-gs-row" data-gs-row="theme"><span class="ok-setup-copy"><strong id="gs-theme-label">Theme</strong><small>Also in the ? menu</small></span><div class="ok-segmented" role="group" aria-labelledby="gs-theme-label">${option('light', 'Light')}${option('dark', 'Dark')}${option('system', 'Follow macOS')}</div></div>`;
  }

  function generalRows() {
    const tools = state.tools;
    const startup = tools?.settings ? [
      toolRow('login', 'Open at login', 'So shortcuts and the menu-bar items are always ready', '', tools.on.login, null, false),
      ...(state.crashRestart === null ? [] : [toolRow('crash_restart', 'Restart after a crash', state.crashRestartError || 'If OfficeKit closes unexpectedly, open it again. Quitting normally does not restart it.', '', state.crashRestart, null, false, Boolean(state.crashRestartError))]),
    ].join('') : NOT_IN_BROWSER;
    const finder = state.finder === null ? '' : `<div class="ok-gs-sub">Finder</div>${toolRow('finder', 'Open in OfficeKit', 'Adds it to Finder\'s right-click menu, under Quick Actions and Services', '', state.finder, null, false)}`;
    return `<div class="ok-gs-sub">Startup</div>${startup}<div class="ok-gs-sub">Appearance</div>${appearanceRow()}${finder}`;
  }

  // Window layouts are configured in the Window layout card below, in this category; the launcher in Settings › Launcher.
  function configure(id) {
    if (id === 'windows') {
      global.document.getElementById('officekit-window-snap')?.scrollIntoView?.({ block: 'nearest' });
      return;
    }
    const category = { desktop: 'launcher', dictation: 'dictation' }[id];
    if (category && typeof global.officekitOpenSettings === 'function') global.officekitOpenSettings(category);
  }

  const STATUS_TEXT = { granted: 'Allowed', undetermined: 'Not allowed', denied: 'Not allowed', unknown: 'Not checked' };

  function permissionRow(permission) {
    const status = setup().accessState()[permission.id] || 'unknown';
    const action = setup().accessAction(permission.id);
    const chipClass = status === 'granted' ? 'ok' : (status === 'unknown' ? '' : 'warn');
    const reportsDenied = permission.id === 'microphone' || permission.id === 'calendar';
    const label = reportsDenied && status === 'denied' ? 'Denied in System Settings'
      : reportsDenied && status === 'undetermined' ? 'Not asked yet' : STATUS_TEXT[status];
    const button = action === 'allow' ? `<button type="button" class="btn btn-sm ok-row-action" data-gs-allow="${permission.id}">Allow</button>`
      : action === 'settings' ? `<button type="button" class="btn btn-sm ok-row-action" data-gs-allow="${permission.id}">Open System Settings</button>` : '';
    const optional = permission.optional ? ' · optional' : '';
    return `<div class="ok-gs-row" data-gs-permission="${permission.id}"><span class="ok-setup-copy"><strong>${permission.label}</strong><small class="${action ? 'warn' : ''}">${escapeText(permission.features.join(', ') + optional)}</small></span><span class="ok-setup-chip ${chipClass}">${label}</span>${button}</div>`;
  }

  function permissionRows() {
    return setup().PERMISSIONS.map(permissionRow).join('');
  }

  // The panes this module fills. Each is rebuilt whole, unless a select inside it is open or focused
  // (rebuilding would close it under the cursor).
  const PANES = {
    general: ROOT_ID,
    permissions: 'permissions-settings',
    launcher: 'launcher-general-settings',
    dictation: 'dictation-settings',
    windows: 'windows-settings',
  };

  function fill(id, markup) {
    const root = global.document.getElementById(id);
    if (!root) return;
    if (root.contains(global.document.activeElement) && global.document.activeElement.tagName === 'SELECT') return;
    root.innerHTML = markup;
  }

  // How many permissions still need the user's attention; the Permissions category shows it as a badge.
  function permissionsNeeded() {
    if (!setup()) return 0;
    return setup().PERMISSIONS.filter(permission => !permission.optional && setup().accessAction(permission.id) !== null).length;
  }

  function render() {
    if (!setup()) return;
    const saved = state.saved;
    const done = saved?.setupDone === true;
    const chip = done
      ? `<span class="ok-setup-chip ok">Setup done${saved?.setupCompletedAt ? ` · ${escapeText(dateText(saved.setupCompletedAt))}` : ''}</span>`
      : '<span class="ok-setup-chip warn">Setup not done</span>';
    const notice = done ? `<div class="ok-gs-row" data-gs-row="setup"><span class="ok-setup-copy"><strong>First-run setup</strong><small>Done${saved?.setupCompletedAt ? ` · ${escapeText(dateText(saved.setupCompletedAt))}` : ''}. Your choices are kept if you run it again.</small></span><a href="#" class="ok-setup-link" data-gs-setup>Run setup again</a></div>`
      : `<div class="ok-access-banner" data-gs-row="setup"><span class="ok-setup-copy"><strong>This Mac is not set up yet</strong><small>The launcher, clipboard, window layouts and speech model are off until you run setup.</small></span><a href="#" class="ok-setup-link" data-gs-setup>Run setup</a></div>`;
    const status = `<p class="ok-setup-status" role="status" aria-live="polite">${escapeText(state.message)}</p>`;
    fill(PANES.general, `<div class="ok-gs-head"><h2 id="general-settings-heading">General</h2>${chip}</div>
      ${generalRows()}
      <div class="ok-gs-sub">Setup</div>${notice}${status}`);
    fill(PANES.permissions, `<div class="ok-gs-head"><h2 id="permissions-settings-heading">Permissions</h2></div>
      <p class="ok-setup-fine">Read from macOS each time you open Settings.</p>
      ${permissionRows()}
      <p class="ok-setup-fine">Allow shows the macOS prompt when macOS still asks. After a refusal macOS never asks again, so the button opens System Settings instead. Files and folders, Finder (Trash) control and AirPods motion are asked the first time you use them and are not listed.</p>`);
    fill(PANES.launcher, `${launcherRows()}${status}`);
    fill(PANES.dictation, `<div class="ok-gs-head"><h2 id="dictation-settings-heading">Dictation</h2></div>${dictationRows()}${status}`);
    fill(PANES.windows, `<div class="ok-gs-head"><h2 id="windows-settings-heading">Windows &amp; desktops</h2></div>${windowsRows()}${status}`);
    global.officekitSettings?.setBadge?.('permissions', permissionsNeeded());
    global.document.dispatchEvent(new CustomEvent('officekit:settings-rendered'));
  }

  async function changeTool(id, enabled) {
    state.message = '';
    try {
      if (id === 'dictation') {
        const result = await setup().setDictationShortcut(enabled);
        if (!result) throw new Error('The speech to text shortcut could not be changed.');
        if (result === 'pending') state.message = 'The shortcut will turn on as soon as the speech model is ready and access is allowed.';
      } else if (id === 'finder') {
        await invoke()('finder_open_in_set', { enabled });
      } else if (id === 'desktops') {
        await invoke()('quick_controls_set_tool', { tool: 'desktops', enabled });
      } else if (id === 'crash_restart') {
        state.crashRestartError = '';
        try { await invoke()('crash_restart_set', { enabled }); }
        catch (error) { state.crashRestartError = typeof error === 'string' ? error : (error?.message || 'Could not change this. Nothing was changed.'); }
      } else {
        const status = await invoke()('global_desktop_status');
        const key = DESKTOP_KEYS[id];
        if (!key) return;
        await invoke()('global_desktop_configure', { settings: { ...status.settings, [key]: enabled } });
      }
    } catch (error) {
      state.message = typeof error === 'string' ? error : (error?.message || 'That change could not be saved.');
    }
    await load();
  }

  const errorText = (error, fallback) => (typeof error === 'string' ? error : (error?.message || fallback));
  const modelLabel = id => setup().MODELS.find(model => model.id === id)?.label || 'The speech model';

  // The download runs in the background; this watches it and turns the shortcut back on afterwards.
  function watchDownload(id) {
    clearTimeout(state.modelTimer);
    state.modelTimer = setTimeout(async () => {
      state.model = await setup().readModel();
      const summary = setup().modelSummary(state.model);
      if (summary.busy) { render(); watchDownload(id); return; }
      if (summary.ready) {
        state.modelMessage = `${modelLabel(id)} is ready.`;
        if (state.resumeShortcut) await setup().setDictationShortcut(true);
      } else {
        state.modelError = true;
        state.modelMessage = state.model?.message || 'The download did not finish. Try Download again.';
        if (state.resumeShortcut) await setup().setDictationShortcut(true);
      }
      state.resumeShortcut = false;
      await load();
    }, 1000);
  }

  function startDownload(id) {
    state.modelError = false;
    state.modelMessage = 'Starting the download…';
    state.model = { ...(state.model || {}), model_id: id, state: 'preparing', message: 'Starting the download…', progress: null };
    render();
    invoke()('dictation_prepare_model').catch(error => {
      state.model = { model_id: id, state: 'failed', message: errorText(error, 'The download failed. Try again.') };
      state.modelError = true;
      state.modelMessage = state.model.message;
      render();
    });
    watchDownload(id);
  }

  // Switching needs the speech to text shortcut off; it is turned off here and back on once the model is ready.
  async function changeModel(id) {
    state.message = '';
    state.modelError = false;
    state.modelMessage = '';
    const wasOn = state.shortcut !== 'disabled';
    try {
      if (wasOn) { await setup().setDictationShortcut(false); state.resumeShortcut = true; }
      await invoke()('dictation_model_select', { modelId: id });
      await setup().saveSettings({ modelId: id });
    } catch (error) {
      if (wasOn) await setup().setDictationShortcut(true);
      state.resumeShortcut = false;
      state.modelError = true;
      state.modelMessage = errorText(error, 'The model could not be changed right now.');
      await load();
      return;
    }
    state.model = await setup().readModel();
    if (setup().modelSummary(state.model).ready) {
      state.modelMessage = `Switched to ${modelLabel(id)}.`;
      if (state.resumeShortcut) await setup().setDictationShortcut(true);
      state.resumeShortcut = false;
      await load();
      return;
    }
    startDownload(id);
  }

  function onClick(event) {
    const theme = event.target.closest('[data-gs-theme]');
    if (theme) {
      global.officekitApplyThemePreference?.(theme.dataset.gsTheme);
      render();
      return;
    }
    const allow = event.target.closest('[data-gs-allow]');
    if (allow) { setup().requestAccess(allow.dataset.gsAllow).then(load); return; }
    if (event.target.closest('[data-gs-download]')) {
      const id = state.model?.model_id || state.saved?.modelId || 'parakeet_v3';
      startDownload(id);
      return;
    }
    if (event.target.closest('[data-gs-setup]')) { event.preventDefault(); setup().open(); return; }
    const link = event.target.closest('[data-gs-configure]');
    if (link) { event.preventDefault(); configure(link.dataset.gsConfigure); }
  }

  function onChange(event) {
    const tool = event.target.closest('[data-gs-tool]');
    if (tool) { changeTool(tool.dataset.gsTool, tool.checked); return; }
    const model = event.target.closest('[data-gs-model]');
    if (model) { model.blur(); changeModel(model.value); }
  }

  function visible() {
    const root = global.document.getElementById('tab-settings');
    return !!root && !root.classList.contains('hidden');
  }

  function start() {
    // Every pane this module fills is inside the Settings tab, so one listener covers them all.
    const root = global.document.getElementById('tab-settings');
    if (!root) return;
    root.addEventListener('click', onClick);
    root.addEventListener('change', onChange);
    const refresh = () => { if (visible()) load(); };
    global.document.addEventListener('officekit:tab-shown', refresh);
    global.document.addEventListener('officekit:setup-closed', refresh);
    global.addEventListener('focus', refresh);
    // Coming back from System Settings while this page is open: re-read the permissions.
    state.timer = setInterval(() => { if (visible() && !global.document.hidden) load(); }, POLL_MS);
  }

  global.officekitGeneralSettings = { load, render };
  if (global.document.readyState === 'loading') global.document.addEventListener('DOMContentLoaded', start);
  else start();
})(window);
