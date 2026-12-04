(function (global) {
  'use strict';

  // The Settings page: a list of categories on the left and one category pane at a time, like macOS System
  // Settings (owner, 2026-12-04). OfficeKit's own settings come first; Mac features (helpers used from any app)
  // follow, each with a dot that is green while it is on. The panes keep their old cards, ids and listeners;
  // this module only switches between them, remembers the last one and opens a category at a given row.
  const CATEGORIES = Object.freeze([
    { id: 'general', group: 'OfficeKit', label: 'General', icon: 'fa-gear', subtitle: 'Everything here stays on this Mac.' },
    { id: 'storage', group: 'OfficeKit', label: 'Storage', icon: 'fa-hard-drive', subtitle: 'A quiet weekly check that tells you when space can be freed. Nothing is removed on its own.' },
    { id: 'permissions', group: 'OfficeKit', label: 'Permissions', icon: 'fa-shield-halved', subtitle: 'What macOS lets OfficeKit do. Read from macOS each time you open Settings.' },
    { id: 'agents', group: 'OfficeKit', label: 'AI agents', icon: 'fa-wand-magic-sparkles', subtitle: 'Files stay on this Mac; an agent sends a file path and gets a small result back.' },
    { id: 'clipboard', group: 'Mac features', label: 'Clipboard & snippets', icon: 'fa-clipboard', feature: 'clipboardHistory', subtitle: 'Everything here stays on this Mac.' },
    { id: 'launcher', group: 'Mac features', label: 'Launcher', icon: 'fa-magnifying-glass', feature: 'launcher', subtitle: 'Find apps, tools, snippets and settings from any app.' },
    { id: 'screenshots', group: 'Mac features', label: 'Screenshots', icon: 'fa-crop-simple', feature: 'captureBar', subtitle: 'The screenshot shortcut and the capture bar.' },
    { id: 'dictation', group: 'Mac features', label: 'Dictation', icon: 'fa-microphone', feature: 'speechToText', subtitle: 'Hold a key and talk to type in any app.' },
    { id: 'windows', group: 'Mac features', label: 'Windows & desktops', icon: 'fa-table-cells-large', feature: 'windowManager', subtitle: 'Snap windows to halves and corners; name and switch desktops.' },
    { id: 'ergonomics', group: 'Mac features', label: 'Ergonomics', icon: 'fa-heart-pulse', feature: 'ergonomics', subtitle: 'Reminders to rest your eyes, move and drink water while you work.' },
  ]);
  const IDS = CATEGORIES.map(category => category.id);
  const LAST_KEY = 'officekit.settings.category';
  const HIGHLIGHT_MS = 2000;

  // Tool pages that became Settings categories. Old links, recents and favorites land here.
  const REDIRECTS = Object.freeze({ 'global-launcher': 'launcher', ergonomics: 'ergonomics' });

  const state = { current: null, badges: {}, features: {}, stopReveal: null };
  const doc = () => global.document;
  const byId = id => doc().getElementById(id);
  const escapeText = value => String(value).replace(/[&<>"']/g, ch => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[ch]);

  function readLast() {
    try { const value = global.localStorage.getItem(LAST_KEY); return IDS.includes(value) ? value : null; } catch (_) { return null; }
  }

  function writeLast(id) {
    try { global.localStorage.setItem(LAST_KEY, id); } catch (_) { /* the category is only a convenience */ }
  }

  function navMarkup() {
    const groups = [...new Set(CATEGORIES.map(category => category.group))];
    return groups.map(group => {
      const items = CATEGORIES.filter(category => category.group === group).map(category => {
        const badge = state.badges[category.id] ? `<span class="ok-settings-nav__badge">${escapeText(state.badges[category.id])} needed</span>` : '';
        const feature = category.feature && typeof state.features[category.feature] === 'boolean'
          ? `<span class="ok-settings-nav__dot${state.features[category.feature] ? ' on' : ''}" aria-hidden="true"></span><span class="sr-only">${state.features[category.feature] ? 'On' : 'Off'}</span>` : '';
        const current = category.id === state.current ? ' aria-current="page"' : '';
        return `<li><a href="#settings/${category.id}" class="ok-settings-nav__link" data-settings-category="${category.id}"${current}><i class="fa-solid ${category.icon}" aria-hidden="true"></i><span class="ok-settings-nav__label">${escapeText(category.label)}</span>${badge}${feature}</a></li>`;
      }).join('');
      return `<p class="ok-settings-nav__group">${escapeText(group)}</p><ul>${items}</ul>`;
    }).join('');
  }

  function renderNav() {
    const nav = byId('settings-nav');
    if (nav) nav.innerHTML = navMarkup();
  }

  function show(id) {
    const category = CATEGORIES.find(item => item.id === id) || CATEGORIES[0];
    state.current = category.id;
    for (const pane of doc().querySelectorAll('[data-settings-pane]')) pane.hidden = pane.dataset.settingsPane !== category.id;
    const subtitle = byId('settings-subtitle');
    if (subtitle) subtitle.textContent = category.subtitle;
    renderNav();
    writeLast(category.id);
    doc().dispatchEvent(new CustomEvent('officekit:settings-category', { detail: { category: category.id } }));
    return category.id;
  }

  // Scrolls to a row, highlights it and moves keyboard focus to its control. `scroll` is false when a
  // re-render puts the highlight back, so the page does not jump again.
  function reveal(selector, scroll = true) {
    if (!selector) return false;
    let row = null;
    try { row = doc().querySelector(selector); } catch (_) { return false; }
    if (!row) return false;
    // The whole settings row, not the label inside it, so the highlight covers the title and the control.
    const target = row.closest('.ok-gs-row') || row.closest('[data-cb-row], [data-settings-row]')
      || row.closest('label') || row.closest('section') || row;
    if (scroll) target.scrollIntoView?.({ block: 'center' });
    target.classList.add('ok-settings-highlight');
    const control = row.matches('input, select, button, textarea, a') ? row : target.querySelector('input:not([disabled]), select:not([disabled]), button:not([disabled]), a[href]');
    control?.focus?.({ preventScroll: true });
    return true;
  }

  function clearHighlight() {
    for (const node of doc().querySelectorAll('.ok-settings-highlight')) node.classList.remove('ok-settings-highlight');
  }

  /**
   * Opens Settings at a category, and optionally at one row (a CSS selector). Settings that load after
   * the page opens re-render their rows, so the row is revealed (or highlighted again) after each render
   * until the highlight ends. Returns false when Settings could not open (for example, the licence
   * guard asked first).
   */
  function open(category, selector) {
    if (typeof global.switchTab === 'function' && global.switchTab('settings') === false) return false;
    show(IDS.includes(category) ? category : (state.current || readLast() || 'general'));
    state.stopReveal?.();
    if (!selector) return true;
    let scrolled = reveal(selector);
    const again = () => { scrolled = reveal(selector, !scrolled) || scrolled; };
    doc().addEventListener('officekit:settings-rendered', again);
    const timer = setTimeout(() => state.stopReveal?.(), scrolled ? HIGHLIGHT_MS : HIGHLIGHT_MS + 3000);
    state.stopReveal = () => {
      clearTimeout(timer);
      doc().removeEventListener('officekit:settings-rendered', again);
      clearHighlight();
      state.stopReveal = null;
    };
    return true;
  }

  function setBadge(id, count) {
    const value = Number.isInteger(count) && count > 0 ? count : 0;
    if ((state.badges[id] || 0) === value) return;
    state.badges[id] = value;
    renderNav();
  }

  // On/off dots for the Mac features, from the same snapshot the Quick controls drawer reads.
  async function refreshFeatures() {
    const invoke = global.__TAURI__?.core?.invoke;
    if (typeof invoke !== 'function') return;
    let snapshot = null;
    let captureBar = null;
    try { snapshot = await invoke('quick_controls_status'); } catch (_) { snapshot = null; }
    try { captureBar = await invoke('capture_bar_settings'); } catch (_) { captureBar = null; }
    const features = {};
    if (snapshot && typeof snapshot === 'object') {
      for (const key of ['clipboardHistory', 'speechToText', 'windowManager', 'ergonomics']) {
        if (typeof snapshot[key] === 'boolean') features[key] = snapshot[key];
      }
      if (typeof snapshot.launcher === 'boolean') features.launcher = snapshot.launcher;
    }
    if (captureBar && typeof captureBar.enabled === 'boolean') features.captureBar = captureBar.enabled;
    state.features = features;
    renderNav();
  }

  function onNavClick(event) {
    const link = event.target.closest('[data-settings-category]');
    if (!link) return;
    event.preventDefault();
    show(link.dataset.settingsCategory);
    byId('settings-heading')?.scrollIntoView?.({ block: 'start' });
  }

  function start() {
    const nav = byId('settings-nav');
    if (!nav) return;
    nav.addEventListener('click', onNavClick);
    show(readLast() || 'general');
    doc().addEventListener('officekit:tab-shown', () => {
      if (!byId('tab-settings')?.classList.contains('hidden')) refreshFeatures();
    });
  }

  global.officekitSettings = Object.freeze({ CATEGORIES, REDIRECTS, open, show, reveal, setBadge, refreshFeatures, current: () => state.current });
  global.officekitOpenSettings = open;
  if (global.document.readyState === 'loading') global.document.addEventListener('DOMContentLoaded', start);
  else start();
})(window);
