(function (global) {
  'use strict';

  // The one slim top bar (item 16): the ? menu, the keyboard shortcuts list, shortcut keys for the bar,
  // typing on the Tools page to search, and the inset the macOS traffic lights need in the overlay title bar.
  const doc = global.document;
  if (!doc) return;

  const isMac = /Mac|iPhone|iPad/.test(global.navigator?.platform || global.navigator?.userAgent || '');
  const MOD = isMac ? '⌘' : 'Ctrl+';

  const SHORTCUTS = [
    ['Search tools, settings and tasks', `${MOD}K`],
    ['Tools', `${MOD}1`],
    ['Activity', `${MOD}2`],
    ['Settings', `${MOD},`],
    ['Keyboard shortcuts', `${MOD}/`],
    ['Recent tools', isMac ? '⌥R' : 'Alt+R'],
    ['Favorites', isMac ? '⌥F' : 'Alt+F'],
    ['Window layouts', isMac ? '⌃⌥ + arrows' : 'Ctrl+Alt + arrows'],
  ];

  const byId = id => doc.getElementById(id);

  function nativeInset() {
    // The window uses an overlay title bar on macOS: the bar shares the row with the traffic lights.
    if (isMac && typeof global.__TAURI__?.core?.invoke === 'function') doc.documentElement.classList.add('ok-native-titlebar');
  }

  // ---- the ? menu ----
  function menuParts() {
    const button = byId('officekit-help-button');
    const menu = byId('officekit-help-menu');
    return button && menu ? { button, menu } : null;
  }

  function menuItems(menu) {
    return [...menu.querySelectorAll('[role="menuitem"]:not([hidden]), [data-theme-choice]')].filter(item => !item.closest('[hidden]'));
  }

  function setMenu(open, focusFirst = false) {
    const parts = menuParts();
    if (!parts) return;
    parts.menu.hidden = !open;
    parts.button.setAttribute('aria-expanded', String(open));
    if (open && focusFirst) menuItems(parts.menu)[0]?.focus();
  }

  function menuIsOpen() {
    const parts = menuParts();
    return Boolean(parts && !parts.menu.hidden);
  }

  function syncAppearance() {
    const preference = doc.documentElement.dataset.themePreference || 'system';
    doc.querySelectorAll('[data-theme-choice]').forEach(button => {
      button.setAttribute('aria-pressed', String(button.dataset.themeChoice === preference));
    });
  }

  function bindMenu() {
    const parts = menuParts();
    if (!parts) return;
    const { button, menu } = parts;
    button.addEventListener('click', () => setMenu(menu.hidden));
    button.addEventListener('keydown', event => {
      if (event.key === 'ArrowDown') { event.preventDefault(); setMenu(true, true); }
    });
    // A choice closes the menu; Appearance stays open so the change can be seen.
    menu.addEventListener('click', event => {
      const target = event.target instanceof Element ? event.target.closest('button') : null;
      if (!target) return;
      const choice = target.dataset.themeChoice;
      if (choice) {
        if (typeof global.officekitApplyThemePreference === 'function') global.officekitApplyThemePreference(choice);
        syncAppearance();
        return;
      }
      if (target.id === 'officekit-help-shortcuts') openShortcuts();
      setMenu(false);
    });
    menu.addEventListener('keydown', event => {
      const items = menuItems(menu);
      const index = items.indexOf(doc.activeElement);
      if (event.key === 'ArrowDown') { event.preventDefault(); items[(index + 1) % items.length]?.focus(); }
      else if (event.key === 'ArrowUp') { event.preventDefault(); items[(index - 1 + items.length) % items.length]?.focus(); }
      else if (event.key === 'Home') { event.preventDefault(); items[0]?.focus(); }
      else if (event.key === 'End') { event.preventDefault(); items.at(-1)?.focus(); }
      else if (event.key === 'Tab') setMenu(false);
    });
    doc.addEventListener('click', event => {
      if (!menu.hidden && event.target instanceof Node && !menu.contains(event.target) && !button.contains(event.target)) setMenu(false);
    });
    doc.addEventListener('keydown', event => {
      if (event.key === 'Escape' && !menu.hidden) { setMenu(false); button.focus(); }
    });
    new MutationObserver(syncAppearance).observe(doc.documentElement, { attributes: true, attributeFilter: ['data-theme', 'data-theme-preference'] });
    syncAppearance();
  }

  // ---- keyboard shortcuts ----
  function shortcutsDialog() {
    let dialog = byId('officekit-shortcuts-dialog');
    if (dialog) return dialog;
    dialog = doc.createElement('div');
    dialog.id = 'officekit-shortcuts-dialog';
    dialog.className = 'ok-shortcuts';
    dialog.hidden = true;
    dialog.setAttribute('role', 'dialog');
    dialog.setAttribute('aria-modal', 'true');
    dialog.setAttribute('aria-labelledby', 'officekit-shortcuts-title');
    const rows = SHORTCUTS.map(([label, keys]) => `<div><dt>${label}</dt><dd><kbd>${keys}</kbd></dd></div>`).join('');
    dialog.innerHTML = `<div class="ok-shortcuts__card"><div class="ok-shortcuts__head"><h2 id="officekit-shortcuts-title">Keyboard shortcuts</h2><button type="button" id="officekit-shortcuts-close" class="ok-text-link">Close</button></div><dl>${rows}</dl></div>`;
    doc.body.append(dialog);
    dialog.addEventListener('click', event => { if (event.target === dialog) closeShortcuts(); });
    byId('officekit-shortcuts-close').addEventListener('click', closeShortcuts);
    return dialog;
  }

  let shortcutsReturnFocus = null;

  function openShortcuts() {
    const dialog = shortcutsDialog();
    shortcutsReturnFocus = doc.activeElement instanceof HTMLElement && doc.activeElement !== doc.body ? doc.activeElement : byId('officekit-help-button');
    dialog.hidden = false;
    byId('officekit-shortcuts-close')?.focus();
  }

  function closeShortcuts() {
    const dialog = byId('officekit-shortcuts-dialog');
    if (!dialog || dialog.hidden) return;
    dialog.hidden = true;
    shortcutsReturnFocus?.focus?.();
  }

  // ---- keys ----
  const EDITABLE = 'input, textarea, select, [contenteditable="true"], [contenteditable=""]';
  const INTERACTIVE = `${EDITABLE}, button, a, summary, [role="button"], [role="menuitem"], [role="tab"], [role="option"]`;

  function toolsPageIsShown() {
    const tools = byId('tab-tools');
    return Boolean(tools && !tools.classList.contains('hidden'));
  }

  function overlayIsOpen() {
    const open = id => { const element = byId(id); return Boolean(element && !element.classList.contains('hidden') && !element.hidden); };
    return ['search-modal', 'support-modal', 'crash-modal', 'update-dialog', 'officekit-tour-modal', 'officekit-shortcuts-dialog'].some(open)
      || Boolean(doc.querySelector('dialog[open]'));
  }

  function onKeydown(event) {
    if (event.isComposing) return;
    const command = (isMac ? event.metaKey : event.ctrlKey) && !event.altKey && !event.shiftKey;
    if (command && ['1', '2', ','].includes(event.key)) {
      event.preventDefault();
      global.switchTab?.(event.key === '1' ? 'tools' : event.key === '2' ? 'activity' : 'settings');
      return;
    }
    if (command && event.key === '/') {
      event.preventDefault();
      if (byId('officekit-shortcuts-dialog')?.hidden === false) closeShortcuts(); else openShortcuts();
      return;
    }
    if (event.key === 'Escape') { closeShortcuts(); return; }
    // Typing anywhere on the Tools page goes to the top search.
    if (event.metaKey || event.ctrlKey || event.altKey || event.key.length !== 1 || event.key === ' ') return;
    if (!toolsPageIsShown() || overlayIsOpen()) return;
    const target = event.target instanceof Element ? event.target : null;
    if (target?.closest(INTERACTIVE)) return;
    event.preventDefault();
    const input = byId('global-search-input');
    Promise.resolve(global.openGlobalSearchModal?.()).catch(() => {});
    if (input) {
      input.value = event.key;
      input.dispatchEvent(new global.Event('input', { bubbles: true }));
      input.setSelectionRange?.(input.value.length, input.value.length);
    }
  }

  function init() {
    nativeInset();
    bindMenu();
    doc.addEventListener('keydown', onKeydown);
  }

  global.OfficeKitChrome = { openShortcuts, closeShortcuts, setMenu, menuIsOpen, SHORTCUTS };
  if (doc.readyState === 'loading') doc.addEventListener('DOMContentLoaded', init);
  else init();
})(typeof window === 'undefined' ? globalThis : window);
