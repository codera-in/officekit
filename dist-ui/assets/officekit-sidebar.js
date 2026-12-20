// The redesigned sidebar (owner-approved prototype, 2026-12-19). `model` says what is current from the page
// state; `mount` renders it into the <nav> and sends clicks to the page's own routing through `actions`.
(function (global) {
  'use strict';

  const FAVORITES_CHIP = '★ Favorites';
  const ITEMS = Object.freeze([
    { id: 'start', label: 'Start', icon: 'fa-house', route: 'tools' },
    { id: 'allTools', label: 'All tools', icon: 'fa-grip', route: 'tools' },
    { id: 'activity', label: 'Activity', icon: 'fa-list-check', route: 'activity' },
    { id: 'favorites', label: 'Favorites', icon: 'fa-star', route: 'tools' },
  ]);
  // Short forms of the licence notices in index.html (OFFICEKIT_LICENSE_NOTICES and the badge words).
  const FOOTERS = Object.freeze({
    active: { tone: 'active', title: 'Activated', detail: 'Files stay on this Mac' },
    checking: { tone: 'checking', title: 'Checking your license…', detail: '' },
    expired: { tone: 'attention', title: 'Check now', detail: 'Connect to the internet to keep using OfficeKit' },
    revoked: { tone: 'attention', title: 'Activate', detail: 'This license is no longer active' },
    removed: { tone: 'attention', title: 'Activate', detail: 'This Mac was removed from your license' },
  });
  const FREE_FOOTER = Object.freeze({ tone: 'free', title: 'Free tools', detail: 'Calculators, converters and developer tools.' });

  function isCurrent(id, { route, view, chip }) {
    if (id === 'activity' || id === 'settings') return route === id;
    if (route !== 'tools') return false;
    if (id === 'favorites') return chip === FAVORITES_CHIP;
    if (chip) return false;
    return id === 'start' ? view !== 'all' : view === 'all';
  }

  // The title bar's name for the screen. A tool page (any tab switchTab maps onto Tools) names itself in its own
  // header row, so the bar stays empty there (ponytail: until Phase 8 merges that row into the title bar).
  function title(s) {
    if (s.route === 'activity') return 'Activity';
    if (s.route === 'settings') return 'Settings';
    if (s.tab && s.tab !== 'tools') return '';
    if (s.chip === FAVORITES_CHIP) return 'Favorites';
    if (s.chip) return s.chip;
    return s.view === 'all' ? 'All tools' : 'Start';
  }

  function model(state) {
    const s = state || {};
    const count = s.favoritesCount > 99 ? '99+' : s.favoritesCount || undefined;
    const items = ITEMS.concat({ id: 'settings', label: 'Settings', icon: 'fa-gear', route: 'settings', key: '⌘,' }).map(item => {
      const out = { id: item.id, label: item.label, icon: item.icon, route: item.route, current: isCurrent(item.id, s) };
      if (item.key) out.key = item.key;
      if (item.id === 'favorites' && count !== undefined) out.count = count;
      return out;
    });
    const categories = (Array.isArray(s.categories) ? s.categories : []).map(name => ({
      name, current: s.route === 'tools' && s.chip === name,
    }));
    return { items, categories, footer: FOOTERS[s.licence] || FREE_FOOTER, title: title(s) };
  }

  // The old tab names, kept on the items that open them: switchTab, the lock chips and the tour find buttons by them.
  const LEGACY_TABS = Object.freeze({ start: 'tools', activity: 'activity', settings: 'settings' });

  let nav = null;
  let actions = {};
  let state = { route: 'tools', view: 'start', chip: '' };
  let builtCategories = null;

  const call = (name, ...args) => { if (typeof actions[name] === 'function') actions[name](...args); };

  function make(tag, className, text) {
    const node = nav.ownerDocument.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined) node.textContent = text;
    return node;
  }

  function itemButton(item) {
    const button = make('button', 'ok-side__item');
    button.setAttribute('type', 'button');
    button.setAttribute('data-sidebar-item', item.id);
    if (LEGACY_TABS[item.id]) button.setAttribute('data-sidebar-tab', LEGACY_TABS[item.id]);
    const icon = make('i', `fa-solid ${item.icon}`);
    icon.setAttribute('aria-hidden', 'true');
    button.append(icon, make('span', 'ok-side__label', item.label));
    if (item.key) button.append(make('kbd', 'ok-side__key', item.key));
    if (item.id === 'activity') {
      // assets/officekit-activity.js fills every element with this attribute with the running-task count.
      const badge = make('span', 'ok-side__badge', '0');
      badge.setAttribute('data-officekit-activity-count', '');
      badge.hidden = true;
      button.append(badge);
    }
    button.addEventListener('click', () => call(item.id));
    return button;
  }

  function categoryButton(name) {
    const button = make('button', 'ok-side__item ok-side__item--category');
    button.setAttribute('type', 'button');
    button.setAttribute('data-sidebar-category', name);
    button.append(make('span', 'ok-side__label', name));
    button.addEventListener('click', () => call('category', name));
    return button;
  }

  function build(m) {
    const list = make('div', 'ok-side__list');
    m.items.filter(item => item.id !== 'settings').forEach(item => list.append(itemButton(item)));
    list.append(make('div', 'ok-side__categories'));
    const sig = make('div', 'ok-side__sig');
    sig.setAttribute('role', 'button');
    sig.setAttribute('tabindex', '0');
    sig.setAttribute('data-sidebar-licence', '');
    sig.addEventListener('click', () => call('licence'));
    sig.addEventListener('keydown', event => {
      if (event.key !== 'Enter' && event.key !== ' ') return;
      event.preventDefault();
      call('licence');
    });
    const bottom = make('div', 'ok-side__bottom');
    bottom.append(itemButton(m.items.find(item => item.id === 'settings')), sig);
    nav.replaceChildren(list, bottom);
    builtCategories = null;
  }

  const setCurrent = (node, on) => (on ? node.setAttribute('aria-current', 'page') : node.removeAttribute('aria-current'));

  // Changes only what moved, so the focused button and the lock chips the page adds to it survive an update.
  function patch(m) {
    for (const item of m.items) {
      const button = nav.querySelector(`[data-sidebar-item="${item.id}"]`);
      if (!button) continue;
      setCurrent(button, item.current);
      let count = button.querySelector('.ok-side__count');
      if (item.count === undefined) { if (count) count.remove(); continue; }
      if (!count) { count = make('span', 'ok-side__count'); button.querySelector('.ok-side__label').after(count); }
      count.textContent = String(item.count);
    }
    const names = m.categories.map(c => c.name).join('\n');
    if (names !== builtCategories) {
      const host = nav.querySelector('.ok-side__categories');
      host.replaceChildren(...(m.categories.length ? [make('p', 'ok-side__group', 'Tools')] : []), ...m.categories.map(c => categoryButton(c.name)));
      builtCategories = names;
    }
    for (const c of m.categories) {
      const button = Array.from(nav.querySelectorAll('[data-sidebar-category]')).find(node => node.getAttribute('data-sidebar-category') === c.name);
      if (button) setCurrent(button, c.current);
    }
    const sig = nav.querySelector('[data-sidebar-licence]');
    sig.className = `ok-side__sig ok-side__sig--${m.footer.tone}`;
    sig.replaceChildren(make('span', 'ok-side__sig-title', m.footer.title), ...(m.footer.detail ? [make('span', 'ok-side__sig-detail', m.footer.detail)] : []));
    const heading = nav.ownerDocument.getElementById('officekit-title');
    if (heading && heading.textContent !== m.title) heading.textContent = m.title;
  }

  function mount(navElement, nextActions) {
    if (!navElement) return;
    nav = navElement;
    actions = nextActions || {};
    const m = model(state);
    build(m);
    patch(m);
  }

  function update(partial) {
    state = Object.assign({}, state, partial);
    if (nav) patch(model(state));
  }

  global.OfficeKitSidebar = { model, mount, update, FAVORITES_CHIP };

  // In the app: mount into the sidebar and route through the page's own functions (index.html).
  const doc = global.document;
  if (!doc || typeof doc.getElementById !== 'function') return;
  const page = (name, ...args) => (typeof global[name] === 'function' ? global[name](...args) : undefined);
  // index.html keeps the licence state in a top-level `let`, shared with this script but not on window.
  // eslint-disable-next-line no-undef
  state.licence = typeof officekitLicenseState === 'string' ? officekitLicenseState : 'none';
  doc.addEventListener('officekit:license-changed', event => update({ licence: event.detail && event.detail.state }));
  doc.addEventListener('officekit:favorites-changed', () => {
    const ids = page('officekitToolsFavoriteIds');
    if (Array.isArray(ids)) update({ favoritesCount: ids.length });
  });
  const boot = () => mount(doc.getElementById('officekit-sidebar-items'), {
    // Start clears a chosen category too: officekitShowToolsSection('') keeps the remembered chip.
    start() { update({ view: 'start' }); page('selectCategoryPill', ''); page('switchTab', 'tools'); page('officekitShowToolsSection', ''); },
    allTools() { page('selectCategoryPill', ''); page('switchTab', 'tools'); update({ view: 'all' }); },
    favorites() { page('switchTab', 'tools'); page('selectCategoryPill', FAVORITES_CHIP); },
    category(name) { page('openToolCategory', name); },
    activity() { page('switchTab', 'activity'); },
    settings() { page('switchTab', 'settings'); },
    licence() { page('openLicenseBadge'); },
  });
  if (doc.readyState === 'loading') doc.addEventListener('DOMContentLoaded', boot); else boot();
})(typeof window !== 'undefined' ? window : globalThis);
