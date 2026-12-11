(function (global) {
  'use strict';

  // The General, Permissions, Launcher, Dictation and Windows & desktops panes of Settings. It reads what the
  // app already owns (desktop settings, the dictation shortcut, macOS permissions) plus the small saved file
  // that setup writes; it copies nothing.
  const ROOT_ID = 'general-settings';
  const POLL_MS = 2000;

  const invoke = () => global.__TAURI__?.core?.invoke;
  const setup = () => global.officekitSetup;
  // Rows, sub-headings and escaping come from the one settings-row component (officekit-settings-row.js).
  const ui = () => global.OfficeKitSettingsRow;
  const escapeText = value => ui().escape(value);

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
    const select = ui().select({
      options: models.map(model => [model.id, model.size ? `${model.label} · ${model.size}` : model.label]),
      value: current.id,
      attrs: { 'data-gs-model': true, 'aria-label': 'Speech model', disabled: Boolean(summary.busy) },
    });
    const chip = summary.ready ? '<span class="ok-setup-chip ok">Downloaded</span>'
      : summary.busy ? `<span class="ok-setup-chip warn">Downloading${summary.fraction === null ? '…' : ` ${summary.fraction}%`}</span>`
        : `<span class="ok-setup-chip warn">${failed ? 'Download failed' : 'Not downloaded'}</span>`;
    const download = !summary.ready && !summary.busy ? ui().actionButton({ text: 'Download', attrs: { 'data-gs-download': true } }) : '';
    const bar = summary.busy ? `<div class="ok-setup-bar" role="progressbar" aria-label="Speech model download" aria-valuemin="0" aria-valuemax="100" aria-valuenow="${summary.fraction ?? 0}"><b style="width:${summary.fraction ?? 0}%"></b></div>` : '';
    const line = state.modelMessage || (summary.busy ? `${summary.text} It keeps going if you leave this page.` : (failed ? state.model.message : ''));
    const row = ui().row({ className: 'ok-gs-model', copy: ui().copy({ label: title, note: current.note }), controls: `
      ${select}
      ${chip}${download}` });
    return `${row}${line ? `<p class="ok-setup-status ${failed || state.modelError ? 'warn' : ''}" role="status" aria-live="polite" data-gs-model-status>${escapeText(line)}</p>` : ''}${bar}`;
  }

  // The settings come over the wire in camelCase (windowsEnabled, openAtLogin); anything else is refused by the native side.
  const DESKTOP_KEYS = { desktop: 'enabled', windows: 'windowsEnabled', login: 'openAtLogin' };

  // Each tool links to where its details are set: shortcuts, gap and edge snapping, panels and keys.
  function toolRow(id, label, note, key, checked, needs, configure, failed = false) {
    const blocked = (needs && setup().accessAction(needs) !== null) || failed;
    const warning = blocked && !failed ? `Needs ${setup().PERMISSIONS.find(permission => permission.id === needs).label} · allow it in Permissions` : note;
    const link = configure ? `<a href="#" class="ok-gs-link" data-gs-configure="${id}" aria-label="Configure ${escapeText(label)}">Configure</a>` : '';
    return ui().switchRow({
      label, note: warning, noteClass: blocked ? 'warn' : '', key,
      input: { 'data-gs-tool': id }, checked: Boolean(checked), disabled: Boolean(blocked && !checked), after: link,
    });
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
    return `${shortcut}${ui().subHeading('Speech model')}${modelRow()}`;
  }

  // Appearance is the same preference as the ? menu's Appearance: light, dark or follow macOS.
  function appearanceRow() {
    const current = global.document.documentElement.dataset.themePreference || 'system';
    const option = (value, text) => ({ text, attrs: { 'data-gs-theme': value, 'aria-pressed': String(current === value) } });
    return ui().row({
      rowAttrs: { 'data-gs-row': 'theme' },
      copy: ui().copy({ label: 'Theme', labelId: 'gs-theme-label', note: 'Also in the ? menu' }),
      controls: ui().segmented({ labelledBy: 'gs-theme-label', buttons: [option('light', 'Light'), option('dark', 'Dark'), option('system', 'Follow macOS')] }),
    });
  }

  // Glass (approved 2026-12-11): how see-through the floating overlays are. The shell sends `glass` only on macOS,
  // where the overlays draw native glass, so the row shows only there.
  const GLASS_LEVELS = [['clear', 'Clear', 'Most see-through (default)'], ['tinted', 'Tinted', 'Frosted, easier to read'], ['solid', 'Solid', 'No transparency']];
  const GLASS_VALUES = GLASS_LEVELS.map(([value]) => value);
  const GLASS_NOTE = 'How see-through the capture bar, dictation HUD, Quick Access, Stats and the Speech Coach workspace are. Reduce Transparency in macOS settings always wins.';

  function glassRow() {
    const current = state.saved?.glass;
    if (!GLASS_VALUES.includes(current)) return '';
    const option = (value, text) => ({ text, attrs: { 'data-gs-glass': value, 'aria-pressed': String(current === value) } });
    const previews = GLASS_LEVELS.map(([value, text, caption]) => `<div class="ok-gs-glass-preview" data-glass-preview="${value}"${value === current ? ' data-selected="true"' : ''}><div class="ok-gs-glass-scene"><span class="ok-gs-glass-card">${escapeText(text)}</span></div><span>${escapeText(caption)}</span></div>`).join('');
    return ui().row({
      rowAttrs: { 'data-gs-row': 'glass' },
      copy: ui().copy({ label: 'Glass', labelId: 'gs-glass-label', note: GLASS_NOTE }),
      controls: `${ui().segmented({ labelledBy: 'gs-glass-label', buttons: GLASS_LEVELS.map(([value, text]) => option(value, text)) })}<div class="ok-gs-glass-previews" aria-hidden="true">${previews}</div>`,
    });
  }

  async function changeGlass(level) {
    if (!GLASS_VALUES.includes(level) || state.saved?.glass === level) return;
    const saved = await setup().saveSettings({ glass: level });
    const ok = Boolean(saved && typeof saved === 'object');
    if (ok) state.saved = saved;
    state.message = ok ? '' : 'Glass could not be changed. Try again.';
    render();
  }

  function generalRows() {
    const tools = state.tools;
    const startup = tools?.settings ? [
      toolRow('login', 'Open at login', 'So shortcuts and the menu-bar items are always ready', '', tools.on.login, null, false),
      ...(state.crashRestart === null ? [] : [toolRow('crash_restart', 'Restart after a crash', state.crashRestartError || 'If OfficeKit closes unexpectedly, open it again. Quitting normally does not restart it.', '', state.crashRestart, null, false, Boolean(state.crashRestartError))]),
    ].join('') : NOT_IN_BROWSER;
    const finder = state.finder === null ? '' : `${ui().subHeading('Finder')}${toolRow('finder', 'Open in OfficeKit', 'Adds it to Finder\'s right-click menu, under Quick Actions and Services', '', state.finder, null, false)}`;
    return `${ui().subHeading('Startup')}${startup}${ui().subHeading('Appearance')}${appearanceRow()}${glassRow()}${finder}`;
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
    const buttonText = { allow: 'Allow', settings: 'Open System Settings' }[action];
    const optional = permission.optional ? ' · optional' : '';
    return ui().actionRow({
      rowAttrs: { 'data-gs-permission': permission.id },
      label: permission.label, note: permission.features.join(', ') + optional, noteClass: action ? 'warn' : '',
      before: `<span class="ok-setup-chip ${chipClass}">${escapeText(label)}</span>`,
      button: buttonText ? { text: buttonText, attrs: { 'data-gs-allow': permission.id } } : null,
    });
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
    const notice = done ? ui().row({
      rowAttrs: { 'data-gs-row': 'setup' },
      copy: ui().copy({ label: 'First-run setup', note: `Done${saved?.setupCompletedAt ? ` · ${dateText(saved.setupCompletedAt)}` : ''}. Your choices are kept if you run it again.` }),
      controls: '<a href="#" class="ok-setup-link" data-gs-setup>Run setup again</a>',
    })
      : `<div class="ok-access-banner" data-gs-row="setup"><span class="ok-setup-copy"><strong>This Mac is not set up yet</strong><small>The launcher, clipboard, window layouts and speech model are off until you run setup.</small></span><a href="#" class="ok-setup-link" data-gs-setup>Run setup</a></div>`;
    const status = `<p class="ok-setup-status" role="status" aria-live="polite">${escapeText(state.message)}</p>`;
    fill(PANES.general, `<div class="ok-gs-head"><h2 id="general-settings-heading">General</h2>${chip}</div>
      ${generalRows()}
      ${ui().subHeading('Setup')}${notice}${status}`);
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
    const glass = event.target.closest('[data-gs-glass]');
    if (glass) { changeGlass(glass.dataset.gsGlass); return; }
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
