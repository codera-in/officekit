// OfficeKit menus for every <select>. WKWebView opens a <select> as a native macOS menu, which macOS draws see-through, and CSS
// cannot change that. This component keeps every real <select> in the page as the trigger and the source of truth (value,
// change events, forms, code that sets .value) and replaces only the open menu with an opaque OfficeKit listbox.
// The select itself stays the visible, focusable control, so it looks and counts exactly as before.
(function (global) {
  'use strict';

  const FILTER_THRESHOLD = 12; // More options than this get a filter field at the top of the menu.
  const MENU_MAX_HEIGHT = 320; // Fixed list height; longer lists scroll inside it.
  const MENU_MIN_FLIP_SPACE = 160; // Below this much room under the field the menu opens above it when there is more room there.
  const VIEWPORT_MARGIN = 8; // The menu never touches or crosses the window edge.
  const MENU_GAP = 4; // Space between the field and the menu.
  const TYPEAHEAD_RESET_MS = 700; // Type-ahead buffer clears after this pause, like native menus.
  const OPEN_KEYS = new Set(['ArrowDown', 'ArrowUp', ' ', 'Enter']);

  let menuState = null;
  let observer = null;
  let documentBound = null;
  let idCounter = 0;

  // ----- Pure logic (unit-tested in tests/officekit-select.test.mjs) -----

  function optionLabel(option) {
    return String(option.label || option.textContent || option.text || '').replace(/\s+/g, ' ').trim();
  }

  // Flattens a select into rows: group headings (from <optgroup>) and options, each option carrying its index in select.options.
  function readItems(select) {
    const items = [];
    let index = 0;
    const addOption = (option, group, groupDisabled) => {
      items.push({
        type: 'option',
        index: index++,
        value: String(option.value ?? ''),
        label: optionLabel(option),
        disabled: Boolean(option.disabled || groupDisabled),
        selected: Boolean(option.selected),
        group,
      });
    };
    for (const child of Array.from(select.children || [])) {
      const tag = String(child.tagName || '').toUpperCase();
      if (tag === 'OPTGROUP') {
        const group = String(child.label || child.getAttribute?.('label') || '').trim();
        items.push({ type: 'group', label: group });
        for (const option of Array.from(child.children || [])) {
          if (String(option.tagName || '').toUpperCase() === 'OPTION') addOption(option, group, child.disabled);
        }
      } else if (tag === 'OPTION') {
        addOption(child, null, false);
      }
    }
    return items;
  }

  function optionCount(items) {
    return items.filter(item => item.type === 'option').length;
  }

  // Keeps options whose label contains every word of the query (case-insensitive) and the headings of groups that still have one.
  function filterItems(items, query) {
    const words = String(query || '').toLowerCase().split(/\s+/).filter(Boolean);
    if (!words.length) return items.slice();
    const matches = item => words.every(word => item.label.toLowerCase().includes(word));
    const result = [];
    let pendingGroup = null;
    for (const item of items) {
      if (item.type === 'group') { pendingGroup = item; continue; }
      if (!matches(item)) continue;
      if (pendingGroup && item.group === pendingGroup.label) { result.push(pendingGroup); pendingGroup = null; }
      result.push(item);
    }
    return result;
  }

  // Positions in `items` of the options a user can move to.
  function enabledPositions(items) {
    const positions = [];
    items.forEach((item, position) => { if (item.type === 'option' && !item.disabled) positions.push(position); });
    return positions;
  }

  // Next enabled option from `from` by `step` (±1 for arrows, ±n for page keys), clamped at the ends; -1 when none is enabled.
  function moveActive(items, from, step) {
    const positions = enabledPositions(items);
    if (!positions.length) return -1;
    if (from < 0) return step < 0 ? positions[positions.length - 1] : positions[0];
    if (step > 0) {
      const ahead = positions.filter(position => position > from);
      return ahead.length ? ahead[Math.min(step, ahead.length) - 1] : positions[positions.length - 1];
    }
    const behind = positions.filter(position => position < from);
    return behind.length ? behind[Math.max(0, behind.length + step)] : positions[0];
  }

  function edgeActive(items, which) {
    const positions = enabledPositions(items);
    if (!positions.length) return -1;
    return which === 'end' ? positions[positions.length - 1] : positions[0];
  }

  // Type-ahead: the first enabled option after `from` whose label starts with the buffer, wrapping. A buffer of one repeated
  // letter cycles through options starting with that letter, as native menus do.
  function typeahead(items, buffer, from) {
    const text = String(buffer || '').toLowerCase();
    if (!text) return -1;
    const repeated = text.length > 1 && [...text].every(char => char === text[0]);
    const needle = repeated ? text[0] : text;
    const positions = enabledPositions(items);
    if (!positions.length) return -1;
    const startAfter = repeated || text.length === 1 ? from : from - 1;
    const ordered = [...positions.filter(position => position > startAfter), ...positions.filter(position => position <= startAfter)];
    return ordered.find(position => items[position].label.toLowerCase().startsWith(needle)) ?? -1;
  }

  // Where the open menu goes: below the field and at least its width, above it when there is too little room below and
  // more above, and always inside the window.
  function placeMenu(field, menu, viewport) {
    const margin = VIEWPORT_MARGIN;
    const width = Math.min(Math.max(field.width, menu.width), Math.max(0, viewport.width - margin * 2));
    const left = Math.min(Math.max(margin, field.left), Math.max(margin, viewport.width - margin - width));
    const below = viewport.height - field.bottom - MENU_GAP - margin;
    const above = field.top - MENU_GAP - margin;
    const wanted = Math.min(menu.height, MENU_MAX_HEIGHT);
    const flipped = below < Math.min(wanted, MENU_MIN_FLIP_SPACE) && above > below;
    const maxHeight = Math.max(0, Math.min(MENU_MAX_HEIGHT, flipped ? above : below));
    const height = Math.min(wanted, maxHeight);
    const top = flipped ? field.top - MENU_GAP - height : field.bottom + MENU_GAP;
    return { top: Math.round(top), left: Math.round(left), width: Math.round(width), maxHeight: Math.round(maxHeight), flipped };
  }

  function isEnhanceable(select) {
    if (!select || String(select.tagName || '').toUpperCase() !== 'SELECT') return false;
    if (select.multiple || Number(select.size) > 1) return false; // Inline list boxes never open a popup menu.
    if (select.getAttribute?.('aria-hidden') === 'true') return false; // A hidden backing select for a custom picker.
    if (select.closest?.('[data-native-select]')) return false;
    return true;
  }

  // Picks option `index` on the real select the way a user would: input and change fire only when the value changes.
  function commit(select, index, EventCtor) {
    if (index < 0 || index >= select.options.length) return false;
    const option = select.options[index];
    if (!option || option.disabled || option.parentNode?.disabled) return false;
    if (select.selectedIndex === index) return false;
    select.selectedIndex = index;
    const Ctor = EventCtor || global.Event;
    select.dispatchEvent(new Ctor('input', { bubbles: true }));
    select.dispatchEvent(new Ctor('change', { bubbles: true }));
    return true;
  }

  // ----- DOM -----

  function accessibleName(select) {
    const labelledBy = select.getAttribute('aria-labelledby');
    if (labelledBy) {
      const text = labelledBy.split(/\s+/).map(id => select.ownerDocument.getElementById(id)?.textContent || '').join(' ').trim();
      if (text) return text;
    }
    const aria = select.getAttribute('aria-label');
    if (aria) return aria;
    const label = select.labels?.[0];
    if (label) {
      const clone = label.cloneNode(true);
      clone.querySelectorAll('select, input, textarea, small').forEach(node => node.remove());
      const text = clone.textContent.replace(/\s+/g, ' ').trim();
      if (text) return text;
    }
    return select.title || 'Options';
  }

  function prepare(select) {
    if (!isEnhanceable(select) || select.dataset.okSelect === 'on') return false;
    select.dataset.okSelect = 'on';
    select.setAttribute('aria-haspopup', 'listbox');
    select.setAttribute('aria-expanded', 'false');
    return true;
  }

  function initialize(root) {
    const scope = root || global.document;
    if (!scope?.querySelectorAll) return 0;
    let count = 0;
    if (scope.tagName && prepare(scope)) count += 1;
    scope.querySelectorAll('select').forEach(select => { if (prepare(select)) count += 1; });
    return count;
  }

  function observe(doc) {
    const target = doc || global.document;
    if (observer || !target?.documentElement || typeof global.MutationObserver !== 'function') return observer;
    observer = new global.MutationObserver(records => {
      for (const record of records) {
        for (const node of record.addedNodes || []) {
          if (node.nodeType === 1) initialize(node);
        }
        if (menuState && record.removedNodes?.length && !menuState.select.isConnected) close(false);
      }
    });
    observer.observe(target.documentElement, { childList: true, subtree: true });
    return observer;
  }

  function nextId() {
    idCounter += 1;
    return `ok-select-${idCounter}`;
  }

  function isOpen(select) {
    return Boolean(menuState && (!select || menuState.select === select));
  }

  function renderList() {
    const { list, doc, select } = menuState;
    const items = menuState.visible;
    list.textContent = '';
    menuState.optionNodes = new Map();
    let groupNode = null;
    let empty = true;
    items.forEach((item, position) => {
      if (item.type === 'group') {
        groupNode = doc.createElement('div');
        groupNode.setAttribute('role', 'group');
        const heading = doc.createElement('div');
        heading.className = 'ok-select-menu__group';
        heading.id = `${menuState.id}-g${position}`;
        heading.setAttribute('role', 'presentation');
        heading.textContent = item.label;
        groupNode.setAttribute('aria-labelledby', heading.id);
        groupNode.append(heading);
        list.append(groupNode);
        return;
      }
      empty = false;
      const row = doc.createElement('div');
      row.className = 'ok-select-menu__option';
      row.id = `${menuState.id}-o${item.index}`;
      row.setAttribute('role', 'option');
      row.dataset.index = String(item.index);
      row.dataset.position = String(position);
      const selected = item.index === select.selectedIndex;
      row.setAttribute('aria-selected', String(selected));
      if (item.disabled) row.setAttribute('aria-disabled', 'true');
      const check = doc.createElement('span');
      check.className = 'ok-select-menu__check';
      check.setAttribute('aria-hidden', 'true');
      check.textContent = selected ? '✓' : '';
      const text = doc.createElement('span');
      text.className = 'ok-select-menu__label';
      text.textContent = item.label || ' ';
      row.append(check, text);
      (item.group !== null && groupNode ? groupNode : list).append(row);
      menuState.optionNodes.set(position, row);
    });
    if (empty) {
      const none = doc.createElement('div');
      none.className = 'ok-select-menu__empty';
      none.setAttribute('role', 'presentation');
      none.textContent = 'No matches';
      list.append(none);
    }
  }

  function setActive(position, scroll = true) {
    if (!menuState) return;
    const previous = menuState.optionNodes.get(menuState.active);
    previous?.classList.remove('ok-select-menu__option--active');
    menuState.active = position;
    const row = menuState.optionNodes.get(position);
    const owner = menuState.filter || menuState.select;
    if (row) {
      row.classList.add('ok-select-menu__option--active');
      owner.setAttribute('aria-activedescendant', row.id);
      if (scroll && typeof row.scrollIntoView === 'function') row.scrollIntoView({ block: 'nearest' });
    } else {
      owner.removeAttribute('aria-activedescendant');
    }
  }

  function position() {
    if (!menuState) return;
    const { select, menu } = menuState;
    const view = select.ownerDocument.defaultView || global;
    const rect = select.getBoundingClientRect();
    menu.style.maxHeight = '';
    menu.style.width = '';
    menu.style.minWidth = `${Math.round(rect.width)}px`;
    const natural = { width: menu.offsetWidth, height: menu.scrollHeight };
    const place = placeMenu(rect, natural, { width: view.innerWidth, height: view.innerHeight });
    menu.style.top = `${place.top}px`;
    menu.style.left = `${place.left}px`;
    menu.style.width = `${place.width}px`;
    menu.style.minWidth = '';
    menu.style.maxHeight = `${place.maxHeight}px`;
    menu.classList.toggle('ok-select-menu--above', place.flipped);
  }

  function open(select) {
    if (!isEnhanceable(select) || select.disabled) return false;
    prepare(select);
    if (menuState) close(false);
    const doc = select.ownerDocument;
    const id = nextId();
    const items = readItems(select);
    const menu = doc.createElement('div');
    menu.className = 'ok-select-menu';
    menu.id = id;
    menu.dataset.okSelectMenu = '';
    const list = doc.createElement('div');
    list.className = 'ok-select-menu__list';
    list.id = `${id}-list`;
    list.setAttribute('role', 'listbox');
    list.setAttribute('aria-label', accessibleName(select));
    let filter = null;
    if (optionCount(items) > FILTER_THRESHOLD) {
      filter = doc.createElement('input');
      filter.type = 'text';
      filter.className = 'ok-select-menu__filter';
      filter.placeholder = 'Type to filter…';
      filter.autocomplete = 'off';
      filter.spellcheck = false;
      filter.setAttribute('role', 'combobox');
      filter.setAttribute('aria-label', `Filter ${accessibleName(select)}`);
      filter.setAttribute('aria-controls', list.id);
      filter.setAttribute('aria-expanded', 'true');
      filter.setAttribute('aria-autocomplete', 'list');
      filter.addEventListener('input', () => {
        menuState.visible = filterItems(menuState.items, filter.value);
        renderList();
        const selectedPosition = menuState.visible.findIndex(item => item.type === 'option' && item.index === select.selectedIndex && !item.disabled);
        setActive(selectedPosition >= 0 ? selectedPosition : edgeActive(menuState.visible, 'start'));
        position();
      });
      filter.addEventListener('keydown', handleOpenKey);
      menu.append(filter);
    }
    menu.append(list);
    menu.addEventListener('mousedown', event => {
      // Keep focus on the select (or the filter) while the menu is used with the mouse.
      if (event.target !== filter) event.preventDefault();
    });
    menu.addEventListener('click', event => {
      const row = event.target.closest?.('[role="option"]');
      if (!row || row.getAttribute('aria-disabled') === 'true') return;
      choose(Number(row.dataset.index));
    });
    menu.addEventListener('mousemove', event => {
      const row = event.target.closest?.('[role="option"]');
      if (row && row.getAttribute('aria-disabled') !== 'true') {
        const at = Number(row.dataset.position);
        if (at !== menuState.active) setActive(at, false);
      }
    });
    menuState = { select, menu, list, filter, items, visible: items, active: -1, id, doc, optionNodes: new Map(), buffer: '', bufferAt: 0 };
    renderList();
    doc.body.append(menu);
    select.setAttribute('aria-expanded', 'true');
    select.setAttribute('aria-controls', list.id);
    select.classList.add('ok-select--open');
    doc.body.classList.add('officekit-select-open');
    position();
    const selectedPosition = items.findIndex(item => item.type === 'option' && item.index === select.selectedIndex && !item.disabled);
    setActive(selectedPosition >= 0 ? selectedPosition : edgeActive(items, 'start'));
    if (filter) filter.focus({ preventScroll: true });
    else if (doc.activeElement !== select) select.focus({ preventScroll: true });
    return true;
  }

  function close(restoreFocus = true) {
    if (!menuState) return;
    const { select, menu, filter } = menuState;
    const hadFocus = filter && filter.ownerDocument.activeElement === filter;
    menuState = null;
    menu.remove();
    select.setAttribute('aria-expanded', 'false');
    select.removeAttribute('aria-activedescendant');
    select.removeAttribute('aria-controls');
    select.classList.remove('ok-select--open');
    select.ownerDocument.body.classList.remove('officekit-select-open');
    if ((restoreFocus || hadFocus) && select.isConnected) select.focus({ preventScroll: true });
  }

  function choose(index) {
    if (!menuState) return;
    const { select } = menuState;
    close(true);
    commit(select, index);
  }

  function handleOpenKey(event) {
    if (!menuState) return;
    const items = menuState.visible;
    const page = Math.max(1, Math.floor(MENU_MAX_HEIGHT / 32) - 1);
    const fromFilter = event.target === menuState.filter;
    let next = null;
    switch (event.key) {
      case 'ArrowDown': next = moveActive(items, menuState.active, 1); break;
      case 'ArrowUp':
        if (event.altKey) { event.preventDefault(); close(true); return; }
        next = moveActive(items, menuState.active, -1); break;
      case 'PageDown': next = moveActive(items, menuState.active, page); break;
      case 'PageUp': next = moveActive(items, menuState.active, -page); break;
      case 'Home': if (fromFilter) return; next = edgeActive(items, 'start'); break;
      case 'End': if (fromFilter) return; next = edgeActive(items, 'end'); break;
      case 'Enter':
        event.preventDefault();
        if (menuState.active >= 0) choose(items[menuState.active].index); else close(true);
        return;
      case 'Escape':
        event.preventDefault();
        event.stopPropagation();
        close(true);
        return;
      case 'Tab':
        close(false);
        return;
      case ' ':
        if (fromFilter) return;
        if (menuState.buffer && Date.now() - menuState.bufferAt < TYPEAHEAD_RESET_MS) break;
        event.preventDefault();
        if (menuState.active >= 0) choose(items[menuState.active].index); else close(true);
        return;
      default: break;
    }
    if (next !== null) {
      event.preventDefault();
      if (next >= 0) setActive(next);
      return;
    }
    if (!fromFilter && event.key.length === 1 && !event.metaKey && !event.ctrlKey && !event.altKey) {
      event.preventDefault();
      const now = Date.now();
      menuState.buffer = now - menuState.bufferAt < TYPEAHEAD_RESET_MS ? menuState.buffer + event.key : event.key;
      menuState.bufferAt = now;
      const found = typeahead(items, menuState.buffer, menuState.active);
      if (found >= 0) setActive(found);
    }
  }

  function onMouseDown(event) {
    const target = event.target;
    if (menuState && target instanceof global.Node && menuState.menu.contains(target)) return;
    const select = target?.closest?.('select');
    if (select && isEnhanceable(select)) {
      if (event.button !== 0) return;
      event.preventDefault(); // Stops WebKit from opening the see-through native menu.
      if (select.disabled) return;
      if (isOpen(select)) { close(true); return; }
      select.focus({ preventScroll: true });
      open(select);
      return;
    }
    if (menuState) close(false);
  }

  function onKeyDown(event) {
    const select = event.target;
    if (!select || String(select.tagName || '').toUpperCase() !== 'SELECT' || !isEnhanceable(select)) return;
    if (isOpen(select)) { handleOpenKey(event); return; }
    if (select.disabled || event.metaKey || event.ctrlKey) return;
    if (OPEN_KEYS.has(event.key) || (event.altKey && event.key === 'ArrowDown')) {
      event.preventDefault();
      open(select);
    }
  }

  function onScroll(event) {
    if (!menuState) return;
    if (event.target instanceof global.Node && menuState.menu.contains(event.target)) return;
    close(false);
  }

  function onResize() { if (menuState) close(false); }

  function bind(doc) {
    const target = doc || global.document;
    if (!target || documentBound === target) return;
    documentBound = target;
    target.addEventListener('mousedown', onMouseDown, true);
    target.addEventListener('keydown', onKeyDown, true);
    target.addEventListener('scroll', onScroll, true);
    const view = target.defaultView || global;
    view.addEventListener?.('resize', onResize);
    view.addEventListener?.('blur', onResize);
    target.addEventListener('change', event => {
      // A value set by code while the menu is open closes it, so it never shows a stale check.
      if (menuState && event.target === menuState.select) close(false);
    });
  }

  function start() {
    const doc = global.document;
    if (!doc) return;
    bind(doc);
    initialize(doc);
    observe(doc);
  }

  const api = {
    FILTER_THRESHOLD, MENU_MAX_HEIGHT,
    readItems, filterItems, moveActive, edgeActive, typeahead, placeMenu, isEnhanceable, commit,
    initialize, observe, open, close, isOpen, start,
    _activeOption: () => (menuState ? menuState.visible[menuState.active] || null : null),
  };
  global.OfficeKitSelect = api;

  if (global.document) {
    if (global.document.readyState === 'loading') global.document.addEventListener('DOMContentLoaded', start, { once: true });
    else start();
  }
})(typeof window !== 'undefined' ? window : globalThis);
