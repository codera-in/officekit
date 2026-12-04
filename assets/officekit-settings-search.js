// Settings search (owner, 2026-12-04): ⌘K and the tool catalogue find Mac features and single settings, not
// only tools. The list is assets/officekit-settings-index.js, the same file the launcher reads natively.
// Matching runs on this Mac; nothing is sent anywhere, and the tool search endpoint is unchanged.
(function (global) {
  'use strict';

  // Settings never push tools off the list: at most this many show before "Show all N settings".
  const SETTINGS_SHOWN = 4;
  const FEATURES_SHOWN = 3;
  const MAX_QUERY = 120;
  const RESULT_SELECTOR = ':is([data-search-feature], [data-search-setting], [data-tool-id][aria-disabled="false"])';

  let index = null;

  function words(text) {
    return String(text || '').toLowerCase().normalize('NFKD').replace(/[̀-ͯ]/g, '')
      .split(/[^a-z0-9⌘⌥⇧⌃]+/).filter(Boolean);
  }

  function valid(data) {
    return data && typeof data === 'object' && Array.isArray(data.settings) && Array.isArray(data.features)
      && data.categories && typeof data.categories === 'object';
  }

  // The list script runs first. A missing or broken list leaves search on tools only, as before.
  function load() {
    if (!index) index = valid(global.OFFICEKIT_SETTINGS_INDEX) ? global.OFFICEKIT_SETTINGS_INDEX : null;
    return index;
  }

  function useIndex(data) {
    index = valid(data) ? data : null;
    return index;
  }

  // A row scores by how well every typed word matches its label (best), keywords, then help text.
  function score(entry, terms) {
    const label = words(entry.label);
    const keywords = (entry.keywords || []).flatMap(words);
    const help = words(entry.help);
    let total = 0;
    for (const term of terms) {
      if (label.some(word => word === term)) total += 6;
      else if (label.some(word => word.startsWith(term))) total += 4;
      else if (keywords.some(word => word === term)) total += 3;
      else if (keywords.some(word => word.startsWith(term))) total += 2;
      else if (term.length >= 3 && help.some(word => word.startsWith(term))) total += 1;
      else return 0;
    }
    return total;
  }

  function rank(entries, terms) {
    return entries.map((entry, order) => ({ entry, order, score: score(entry, terms) }))
      .filter(item => item.score > 0)
      .sort((a, b) => b.score - a.score || a.order - b.order)
      .map(item => item.entry);
  }

  /** Matches for a query: { features: [...], settings: [...] }, best first. Empty when the list did not load. */
  function search(query) {
    load();
    const terms = words(String(query || '').slice(0, MAX_QUERY));
    if (!index || !terms.length) return { features: [], settings: [] };
    return { features: rank(index.features, terms), settings: rank(index.settings, terms) };
  }

  function categoryLabel(id) {
    return index?.categories?.[id] || 'Settings';
  }

  function find(id) {
    return index?.settings.find(entry => entry.id === id) || null;
  }

  // The current state of an on/off setting, read from its switch: "On", "Off", or '' when unknown.
  function state(entry) {
    if (!entry?.toggle || !global.document) return '';
    let control = null;
    try { control = global.document.querySelector(entry.selector); } catch (_) { control = null; }
    if (!control || control.type !== 'checkbox') return '';
    return control.checked ? 'On' : 'Off';
  }

  function open(entry) {
    if (!entry || typeof global.officekitOpenSettings !== 'function') return false;
    return global.officekitOpenSettings(entry.category, entry.selector) !== false;
  }

  function openFeature(feature) {
    if (!feature || typeof global.officekitOpenSettings !== 'function') return false;
    return global.officekitOpenSettings(feature.id) !== false;
  }

  function escape(text) {
    return String(text ?? '').replace(/[&<>"']/g, character => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[character]));
  }

  const ICONS = Object.freeze({
    general: 'fa-gear', permissions: 'fa-shield-halved', agents: 'fa-wand-magic-sparkles', clipboard: 'fa-clipboard',
    launcher: 'fa-magnifying-glass', screenshots: 'fa-crop-simple', dictation: 'fa-microphone',
    windows: 'fa-table-cells-large', ergonomics: 'fa-heart-pulse',
  });

  function rowHtml(kind, id, icon, title, subtitle, badge, side) {
    return `<div class="ok-search-row" role="button" tabindex="0" data-search-${kind}="${escape(id)}" aria-label="Open ${escape(title)} in Settings">`
      + `<span class="ok-search-row__icon" aria-hidden="true"><i class="fa-solid ${escape(icon)}"></i></span>`
      + `<span class="ok-search-row__copy"><span class="ok-search-row__title">${escape(title)}${badge ? ` <span class="ok-search-row__badge">${escape(badge)}</span>` : ''}</span>`
      + `<span class="ok-search-row__help">${escape(subtitle)}</span></span>`
      + (side ? `<span class="ok-search-row__state">${escape(side)}</span>` : '')
      + '</div>';
  }

  /**
   * The Mac features and Settings groups for a result list, in that order. `all` shows every setting instead of
   * the first four. Returns '' when nothing matches.
   */
  function groupsHtml(results, options = {}) {
    const features = results.features.slice(0, FEATURES_SHOWN);
    const settings = options.all ? results.settings : results.settings.slice(0, SETTINGS_SHOWN);
    let html = '';
    if (features.length) {
      html += '<div class="ok-search-group" role="group" aria-label="Mac features"><div class="ok-search-group__title">Mac features</div>'
        + features.map(feature => rowHtml('feature', feature.id, ICONS[feature.id] || 'fa-gear', feature.label, feature.help, 'Mac feature', '')).join('')
        + '</div>';
    }
    if (settings.length) {
      const more = results.settings.length - settings.length;
      html += '<div class="ok-search-group" role="group" aria-label="Settings"><div class="ok-search-group__title">Settings</div>'
        + settings.map(entry => rowHtml('setting', entry.id, ICONS[entry.category] || 'fa-gear', entry.label, `${entry.help} · ${categoryLabel(entry.category)}`, '', state(entry))).join('')
        + (more > 0 ? `<button type="button" class="ok-text-link ok-search-group__more" data-search-all-settings>Show all ${results.settings.length} settings</button>` : '')
        + '</div>';
    }
    return html;
  }

  // Click and Enter on the rows groupsHtml made. `onOpen` runs first (for example, to close ⌘K).
  function bind(container, results, onOpen, rerender) {
    const activate = row => {
      const setting = row.dataset.searchSetting;
      const feature = row.dataset.searchFeature;
      onOpen?.();
      if (setting) open(find(setting));
      else if (feature) openFeature(index?.features.find(item => item.id === feature));
    };
    for (const row of container.querySelectorAll('[data-search-setting], [data-search-feature]')) {
      row.addEventListener('click', () => activate(row));
      row.addEventListener('keydown', event => {
        if (event.key === 'Enter' || event.key === ' ') {
          event.preventDefault();
          activate(row);
          return;
        }
        if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return;
        // Arrows move through settings and the tools below them as one list.
        event.preventDefault();
        const rows = [...container.querySelectorAll(RESULT_SELECTOR)];
        const at = rows.indexOf(row);
        const next = rows[at + (event.key === 'ArrowDown' ? 1 : -1)];
        if (next) next.focus();
        else if (event.key === 'ArrowUp' && at === 0) global.document.getElementById('global-search-input')?.focus();
      });
    }
    container.querySelector('[data-search-all-settings]')?.addEventListener('click', event => {
      event.preventDefault();
      rerender?.({ all: true });
    });
  }

  global.officekitSettingsSearch = Object.freeze({
    load, useIndex, search, state, open, openFeature, find, categoryLabel, groupsHtml, bind, SETTINGS_SHOWN, words,
  });
  load();
})(typeof window !== 'undefined' ? window : globalThis);
