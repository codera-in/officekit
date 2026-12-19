// The redesigned sidebar (owner-approved prototype, 2026-12-19). `model` says what is current from the page
// state; `mount` renders it into the <nav> and sends clicks to the page's own routing through `actions`.
(function (global) {
  'use strict';

  const FAVORITES_CHIP = '★ Favorites';
  const ITEMS = Object.freeze([
    { id: 'start', label: 'Start', icon: 'fa-house', route: 'tools' },
    { id: 'allTools', label: 'All tools', icon: 'fa-grip', route: 'tools' },
    { id: 'favorites', label: 'Favorites', icon: 'fa-star', route: 'tools' },
    { id: 'activity', label: 'Activity', icon: 'fa-clock-rotate-left', route: 'activity' },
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
    return { items, categories, footer: FOOTERS[s.licence] || FREE_FOOTER };
  }

  const escapeHtml = value => String(value).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

  function itemHtml(item) {
    const current = item.current ? ' aria-current="page"' : '';
    const count = item.count !== undefined ? `<span class="ok-side__count">${escapeHtml(item.count)}</span>` : '';
    const key = item.key ? `<kbd class="ok-side__key">${escapeHtml(item.key)}</kbd>` : '';
    return `<button type="button" class="ok-side__item" data-sidebar-tab="${item.id}"${current}>`
      + `<i class="fa-solid ${item.icon}" aria-hidden="true"></i><span class="ok-side__label">${escapeHtml(item.label)}</span>${count}${key}</button>`;
  }

  function render(m) {
    const settings = m.items.find(item => item.id === 'settings');
    const categories = m.categories.length
      ? `<p class="ok-side__group">Tools</p>${m.categories.map(c => `<button type="button" class="ok-side__item ok-side__item--category" data-sidebar-category="${escapeHtml(c.name)}"${c.current ? ' aria-current="page"' : ''}><span class="ok-side__label">${escapeHtml(c.name)}</span></button>`).join('')}`
      : '';
    const f = m.footer;
    return `<div class="ok-side__list">${m.items.filter(item => item.id !== 'settings').map(itemHtml).join('')}${categories}</div>`
      + `<div class="ok-side__bottom">${itemHtml(settings)}`
      + `<div class="ok-side__sig ok-side__sig--${f.tone}" role="button" tabindex="0" data-sidebar-licence>`
      + `<span class="ok-side__sig-title">${escapeHtml(f.title)}</span>${f.detail ? `<span class="ok-side__sig-detail">${escapeHtml(f.detail)}</span>` : ''}</div></div>`;
  }

  let nav = null;
  let actions = {};
  let state = {};

  function dispatch(target) {
    const hit = target && target.closest && target.closest('[data-sidebar-tab], [data-sidebar-category], [data-sidebar-licence]');
    if (!hit || !nav.contains(hit)) return false;
    const call = (name, ...args) => typeof actions[name] === 'function' && actions[name](...args);
    if (hit.hasAttribute('data-sidebar-licence')) call('licence');
    else if (hit.hasAttribute('data-sidebar-category')) call('category', hit.getAttribute('data-sidebar-category'));
    else call(hit.getAttribute('data-sidebar-tab'));
    return true;
  }

  function mount(navElement, nextActions) {
    if (!navElement) return;
    const first = nav !== navElement;
    nav = navElement;
    actions = nextActions || {};
    if (first) {
      nav.addEventListener('click', event => { dispatch(event.target); });
      nav.addEventListener('keydown', event => {
        if ((event.key === 'Enter' || event.key === ' ') && event.target.hasAttribute && event.target.hasAttribute('data-sidebar-licence')) {
          event.preventDefault();
          dispatch(event.target);
        }
      });
    }
    nav.innerHTML = render(model(state));
  }

  function update(partial) {
    state = Object.assign({}, state, partial);
    if (nav) nav.innerHTML = render(model(state));
  }

  global.OfficeKitSidebar = { model, mount, update, FAVORITES_CHIP };
})(typeof window !== 'undefined' ? window : globalThis);
