/* Settings › Storage (UI/UX item 9) and the sidebar badge for the automatic storage check.
   Renders into <section id="storage-settings"> and saves every change at once (no Save button).
   The menu-bar process owns the settings file; this layer may only remove skip folders, never add paths. */
(function (global) {
  'use strict';
  const choices = Object.freeze({
    frequencyDays: [[1, 'Daily'], [7, 'Weekly'], [30, 'Monthly']],
    freePercent: [[5, 'Under 5%'], [10, 'Under 10%'], [15, 'Under 15%'], [20, 'Under 20%']],
    safeGb: [[5, 'Over 5 GB'], [10, 'Over 10 GB'], [20, 'Over 20 GB'], [50, 'Over 50 GB']],
    scope: [['system', 'Entire computer · local disks'], ['home', 'My home folder']],
    olderThanDays: [[30, 'Not opened in 30 days'], [60, 'Not opened in 60 days'], [90, 'Not opened in 90 days'], [180, 'Not opened in 6 months'], [365, 'Not opened in a year']],
  });
  const defaults = Object.freeze({ version: 1, autoCheck: true, frequencyDays: 7, freePercent: 10, safeGb: 10, scope: 'system', olderThanDays: 90, skipFolders: [] });
  let settings = null, editing = false, saving = Promise.resolve();

  const invoke = () => typeof global.__TAURI__?.core?.invoke === 'function' ? global.__TAURI__.core.invoke : null;
  const node = (tag, text = '', className = '') => { const element = document.createElement(tag); if (text) element.textContent = text; if (className) element.className = className; return element; };
  const link = (text, action, id) => { const button = node('button', text, 'link ok-text-link'); button.type = 'button'; button.dataset.inlineAction = 'true'; if (id) button.id = id; button.onclick = action; return button; };

  /* Only known keys with allowed values survive; anything else falls back to the default. */
  function normalise(value) {
    const result = { ...defaults, skipFolders: [] };
    if (!value || typeof value !== 'object') return result;
    if (typeof value.autoCheck === 'boolean') result.autoCheck = value.autoCheck;
    for (const key of ['frequencyDays', 'freePercent', 'safeGb', 'scope', 'olderThanDays']) {
      if (choices[key].some(([allowed]) => allowed === value[key])) result[key] = value[key];
    }
    if (Array.isArray(value.skipFolders)) result.skipFolders = value.skipFolders.filter(path => typeof path === 'string' && path.startsWith('/') && path.length <= 4096).slice(0, 32);
    return result;
  }

  function row(id, title, sub, control) {
    const wrap = node('div', '', 'ok-gs-row'); wrap.id = `${id}-row`;
    const copy = node('label', '', 'ok-setup-copy'); copy.htmlFor = id;
    copy.append(node('strong', title)); if (sub) copy.append(node('small', sub));
    wrap.append(copy, control); return wrap;
  }
  function select(id, key, label) {
    const element = node('select', '', 'select select-sm'); element.id = id; element.title = label;
    for (const [value, text] of choices[key]) { const option = node('option', text); option.value = String(value); element.append(option); }
    element.value = String(settings[key]);
    element.onchange = () => save({ [key]: typeof defaults[key] === 'number' ? Number(element.value) : element.value });
    return element;
  }

  function render() {
    const root = document.getElementById('storage-settings'); if (!root) return;
    const body = root.querySelector('#storage-settings-body'); if (!body) return;
    if (!invoke()) { body.replaceChildren(node('p', 'Storage settings are available in the OfficeKit desktop app.', 'ok-setup-fine')); return; }
    if (!settings) { body.replaceChildren(node('p', 'Loading…', 'ok-setup-fine')); return; }
    const toggle = node('input', '', 'toggle toggle-primary toggle-sm shrink-0'); toggle.type = 'checkbox'; toggle.id = 'storage-auto-check'; toggle.checked = settings.autoCheck;
    toggle.onchange = () => save({ autoCheck: toggle.checked });
    const auto = [
      node('h3', 'Automatic checks', 'ok-gs-sub'),
      row('storage-auto-check', 'Check storage automatically', 'A quiet, low-priority scan. Only when the Mac is idle and on power. Nothing is removed.', toggle),
      row('storage-frequency', 'How often', '', select('storage-frequency', 'frequencyDays', 'How often')),
      row('storage-free-percent', 'Notify me when free space is', 'Or under 20 GB, whichever comes first', select('storage-free-percent', 'freePercent', 'Notify me when free space is')),
      row('storage-safe-gb', '…or when this much can be freed safely', '', select('storage-safe-gb', 'safeGb', 'Or when this much can be freed safely')),
    ];
    for (const element of auto.slice(2)) for (const control of element.querySelectorAll('select')) control.disabled = !settings.autoCheck;
    const count = settings.skipFolders.length;
    const skip = node('div', '', 'ok-gs-row'); skip.id = 'storage-skip-row';
    const copy = node('div', '', 'ok-setup-copy'); copy.append(node('strong', 'Folders to skip'), node('small', count ? `${count} folder${count === 1 ? '' : 's'}` : 'None'));
    skip.append(copy, link(editing ? 'Done' : 'Edit', () => { editing = !editing; render(); }, 'storage-skip-edit'));
    const scope = [
      node('h3', 'What to look at', 'ok-gs-sub'),
      row('storage-scope', 'Scope', '', select('storage-scope', 'scope', 'Scope')),
      row('storage-older-than', 'Old downloads', 'Listed as “Your files”, never pre-selected', select('storage-older-than', 'olderThanDays', 'Old downloads')),
      skip,
    ];
    if (editing) {
      const list = node('ul', '', 'ok-storage-skip-list'); list.id = 'storage-skip-list';
      for (const path of settings.skipFolders) {
        const item = node('li'); item.append(node('span', path), link('Remove', () => save({ skipFolders: settings.skipFolders.filter(other => other !== path) }), ''));
        list.append(item);
      }
      const add = node('li'); add.append(link('Add folder…', addFolder, 'storage-skip-add')); list.append(add);
      scope.push(list);
    }
    const status = node('p', '', 'ok-setup-fine'); status.id = 'storage-settings-status'; status.setAttribute('role', 'status'); status.setAttribute('aria-live', 'polite');
    body.replaceChildren(...auto, ...scope, status);
  }
  function setStatus(text) { const element = document.getElementById('storage-settings-status'); if (element) element.textContent = text; }

  function save(change) {
    const call = invoke(); if (!call || !settings) return saving;
    const next = { ...settings, ...change };
    settings = next; render();
    saving = saving.then(() => call('storage_settings_set', { settings: next }))
      .then(saved => { settings = normalise(saved); render(); setStatus('Saved.'); })
      .catch(error => { setStatus(typeof error === 'string' ? error : 'The setting could not be saved.'); return load(); });
    return saving;
  }
  async function addFolder() {
    const call = invoke(); if (!call) return;
    try { settings = normalise(await call('storage_skip_folder_add')); editing = true; render(); }
    catch (error) { setStatus(typeof error === 'string' ? error : 'The folder could not be added.'); }
  }
  async function load() {
    const call = invoke(); if (!call) { render(); return; }
    try { settings = normalise(await call('storage_settings_get')); } catch { settings = normalise(null); }
    render();
  }

  /* Sidebar badge: the amount the automatic check found, until the storage page is looked at. */
  function badge(bytes) {
    const nav = document.querySelector('#app-sidebar nav[aria-label="Workspace"] ul'); if (!nav) return;
    let item = document.getElementById('sidebar-storage');
    if (!Number.isSafeInteger(bytes) || bytes <= 0) { item?.remove(); return; }
    if (!item) {
      item = node('li'); item.id = 'sidebar-storage';
      const button = node('button', '', 'ok-sidebar-link btn btn-ghost'); button.type = 'button';
      button.onclick = () => { if (typeof global.officekitStorageOpenGroup === 'function') global.officekitStorageOpenGroup(null); };
      const icon = node('span', '', 'ok-nav-icon'); const glyph = node('i', '', 'fa-solid fa-hard-drive'); glyph.setAttribute('aria-hidden', 'true'); icon.append(glyph);
      button.append(icon, node('span', 'Storage', 'ok-nav-label'), node('span', '', 'ok-sidebar-badge is-storage'));
      button.title = 'Storage analyser';
      item.append(button); nav.append(item);
    }
    const amount = typeof global.officekitStorageBytes === 'function' ? global.officekitStorageBytes(bytes) : `${(bytes / 1e9).toFixed(1)} GB`;
    item.querySelector('.ok-sidebar-badge').textContent = amount;
    item.querySelector('button').setAttribute('aria-label', `Storage analyser, ${amount} can be freed safely`);
  }
  async function startBadge() {
    const call = invoke(); if (!call) return;
    try { const status = await call('storage_auto_status'); badge(status?.badgeBytes ?? null); } catch {}
    try { await global.__TAURI__?.event?.listen?.('storage-badge', ({ payload }) => badge(payload?.badgeBytes ?? null)); } catch {}
  }

  global.officekitStorageBadge = badge;
  global.officekitStorageSettings = { load, render, normalise, choices, defaults };
  function start() { void load(); void startBadge(); }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start, { once: true }); else start();
})(window);
