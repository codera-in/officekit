/* Developer utilities: the Timestamp, Text and UUID views and the strip that moves between all of its views (UI item 21).
   Timestamp replaces Timestamp Converter, Text replaces Text Metrics and Change Case, UUID replaces UUID Generator. The engines
   are the existing /api/developer routes; every result reaches the page through textContent. Time zones the person adds are
   remembered on this Mac (zone names only). UUIDs and typed text are never stored. */
(function (global) {
  'use strict';

  const doc = global.document;
  const ZONES_KEY = 'officekit.timestamp.zones.v1';
  const MAX_ZONES = 8;
  const ZONE_PATTERN = /^[A-Za-z][A-Za-z0-9_+\-/]{0,63}$/;
  const DEBOUNCE_MS = 150;
  const UUID_COUNTS = Object.freeze([1, 5, 10, 20, 100, 1000]);
  const UUID_DOWNLOAD_OVER = 20;
  const UUID_NAMESPACES = Object.freeze([['dns', 'DNS name'], ['url', 'URL'], ['oid', 'OID'], ['x500', 'X.500 name']]);
  const CASES = Object.freeze([['lower', 'lowercase'], ['upper', 'UPPERCASE'], ['title', 'Title Case'], ['sentence', 'Sentence case'], ['camel', 'camelCase'], ['pascal', 'PascalCase'], ['snake', 'snake_case'], ['kebab', 'kebab-case'], ['constant', 'CONSTANT_CASE']]);
  const LOCALES = Object.freeze([['root', 'Standard'], ['tr', 'Turkish'], ['az', 'Azeri']]);
  // The views of the workbench, in order. `mode` is a converter mode; Base64 and Hash live in the older operation page.
  const VIEWS = Object.freeze([
    { key: 'json', label: 'JSON & YAML', mode: 'json_formatter' },
    { key: 'base64', label: 'Base64', mode: 'developer_tools', operation: 'base64_encode' },
    { key: 'url', label: 'URL', mode: 'url_codec' },
    { key: 'jwt', label: 'JWT', mode: 'jwt_inspector' },
    { key: 'hash', label: 'Hash', mode: 'developer_tools', operation: 'hashes' },
    { key: 'timestamp', label: 'Timestamp', mode: 'dev_timestamp', tool: 'timestamp_converter' },
    { key: 'text', label: 'Text', mode: 'dev_text', tool: 'text_metrics' },
    { key: 'lines', label: 'Lines', mode: 'dev_lines', tool: 'text_lines' },
    { key: 'find', label: 'Find', mode: 'dev_find', tool: 'text_find' },
    { key: 'markdown', label: 'Markdown', mode: 'dev_markdown', tool: 'markdown_editor' },
    { key: 'uuid', label: 'UUID', mode: 'dev_uuid', tool: 'uuid_generator' },
  ]);
  const MODE_PANEL = Object.freeze({ json_formatter: 'devlive-json-formatter-panel', url_codec: 'devlive-url-codec-panel', jwt_inspector: 'devlive-jwt-inspector-panel', developer_tools: 'developer-tools-panel',
    dev_timestamp: 'devlive-dev-timestamp-panel', dev_text: 'devlive-dev-text-panel', dev_uuid: 'devlive-dev-uuid-panel', dev_lines: 'devlive-dev-lines-panel', dev_find: 'devlive-dev-find-panel', dev_markdown: 'devlive-dev-markdown-panel' });
  // Tools batch 1 (TB-8): the Text view's transformation rows, Lines and Find.
  const TRANSFORM_ROWS = Object.freeze([['slug', 'Slug'], ['strip_html', 'Without HTML tags'], ['straight_quotes', 'Straight quotes'], ['smart_quotes', 'Smart quotes'], ['single_spaces', 'Single spaces']]);
  const PLACEHOLDER_COUNTS = Object.freeze([1, 3, 5, 10]);
  const PLACEHOLDER_DEFAULT = 3;
  const PLACEHOLDER_BASE = Object.freeze([
    'Lorem ipsum dolor sit amet, consectetur adipiscing elit, sed do eiusmod tempor incididunt ut labore et dolore magna aliqua. Ut enim ad minim veniam, quis nostrud exercitation ullamco laboris nisi ut aliquip ex ea commodo consequat.',
    'Duis aute irure dolor in reprehenderit in voluptate velit esse cillum dolore eu fugiat nulla pariatur. Excepteur sint occaecat cupidatat non proident, sunt in culpa qui officia deserunt mollit anim id est laborum.',
    'Curabitur pretium tincidunt lacus. Nulla gravida orci a odio. Nullam varius, turpis et commodo pharetra, est eros bibendum elit, nec luctus magna felis sollicitudin mauris. Integer in mauris eu nibh euismod gravida.',
    'Praesent dapibus, neque id cursus faucibus, tortor neque egestas augue, eu vulputate magna eros eu erat. Aliquam erat volutpat. Nam dui mi, tincidunt quis, accumsan porttitor, facilisis luctus, metus.',
    'Phasellus ultrices nulla quis nibh. Quisque a lectus. Donec consectetuer ligula vulputate sem tristique cursus. Nam nulla quam, gravida non, commodo a, sodales sit amet, nisi.',
  ]);
  // Ten fixed paragraphs, so the same choice always inserts the same text.
  const PLACEHOLDER_PARAGRAPHS = Object.freeze(Array.from({ length: 10 }, (_, index) => PLACEHOLDER_BASE[index % PLACEHOLDER_BASE.length]));
  const LINE_SORTS = Object.freeze([['none', 'Off'], ['asc', 'A to Z'], ['desc', 'Z to A'], ['natural', 'Natural'], ['length', 'By length']]);
  const LINE_THENS = Object.freeze([['keep', 'Keep'], ['reverse', 'Reverse'], ['shuffle', 'Shuffle']]);
  const EXTRACT_KINDS = Object.freeze([['emails', 'Emails'], ['links', 'Links'], ['phones', 'Phone numbers'], ['numbers', 'Numbers'], ['tags', 'Hashtags & mentions'], ['pattern', 'My pattern']]);
  // Highlighting the matches is skipped above this size; the result and the count still show.
  const MAX_HIGHLIGHT_CHARS = 200000;

  const slice = () => global.OfficeKitDeveloperSlice;
  const byId = id => doc.getElementById(id);
  const el = (tag, className, text) => {
    const node = doc.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined && text !== null) node.textContent = text;
    return node;
  };
  const button = (text, id, className = 'btn btn-primary') => { const node = el('button', className, text); node.type = 'button'; if (id) node.id = id; return node; };
  const link = (text, id, onclick) => { const node = el('button', 'ok-text-link', text); node.type = 'button'; if (id) node.id = id; if (onclick) node.onclick = onclick; return node; };
  const debounce = fn => { let timer = 0; return (...args) => { global.clearTimeout(timer); timer = global.setTimeout(() => fn(...args), DEBOUNCE_MS); }; };
  const allowed = view => !view.tool || typeof global.officekitReleaseAllowsTool !== 'function' || global.officekitReleaseAllowsTool(view.tool);

  // ---------------------------------------------------------------- pure helpers
  // What kind of timestamp was typed: a number (seconds, milliseconds or microseconds by size), an ISO date with an
  // offset, or a local date and time. Returns null when it is none of these.
  function detectTimestamp(raw) {
    const value = String(raw ?? '').trim();
    if (!value) return null;
    if (/^[+-]?\d+(\.\d+)?$/.test(value)) {
      const digits = value.replace(/^[+-]/, '').split('.')[0].length;
      const inputType = digits >= 15 ? 'unix_microseconds' : digits >= 12 ? 'unix_milliseconds' : 'unix_seconds';
      return { value, inputType, unit: { unix_seconds: 'seconds', unix_milliseconds: 'milliseconds', unix_microseconds: 'microseconds' }[inputType] };
    }
    const iso = /^(\d{4}-\d{2}-\d{2})[T ](\d{2}:\d{2})(:\d{2}(?:\.\d{1,6})?)?\s*(Z|[+-]\d{2}:?\d{2})$/i.exec(value);
    if (iso) {
      const offset = iso[4].toUpperCase() === 'Z' ? 'Z' : iso[4].replace(/^([+-]\d{2}):?(\d{2})$/, '$1:$2');
      return { value: `${iso[1]}T${iso[2]}${iso[3] || ':00'}${offset}`, inputType: 'iso_8601', unit: 'date' };
    }
    if (/^\d{4}-\d{2}-\d{2}([T ]\d{2}:\d{2}(:\d{2}(\.\d+)?)?)?$/.test(value)) {
      const full = /^\d{4}-\d{2}-\d{2}$/.test(value) ? `${value}T00:00:00` : value.replace(' ', 'T');
      return { value: full, inputType: 'local_datetime', unit: 'your time' };
    }
    return null;
  }
  function loadZones(storage = global.localStorage) {
    try {
      const parsed = JSON.parse(storage.getItem(ZONES_KEY) || '[]');
      if (!Array.isArray(parsed)) return [];
      return [...new Set(parsed.filter(zone => typeof zone === 'string' && ZONE_PATTERN.test(zone)))].slice(0, MAX_ZONES);
    } catch (_) { return []; }
  }
  function saveZones(zones, storage = global.localStorage) {
    try { storage.setItem(ZONES_KEY, JSON.stringify(zones.slice(0, MAX_ZONES))); } catch (_) { /* private window: not remembered */ }
  }
  // Chunks of at most eight zones, because one request converts to eight at most.
  const zoneChunks = zones => { const out = []; for (let i = 0; i < zones.length; i += MAX_ZONES) out.push(zones.slice(i, i + MAX_ZONES)); return out; };
  function relativeText(targetMs, nowMs) {
    const seconds = Math.round((targetMs - nowMs) / 1000);
    const abs = Math.abs(seconds);
    if (abs < 5) return 'now';
    const units = [['year', 31536000], ['month', 2592000], ['day', 86400], ['hour', 3600], ['minute', 60], ['second', 1]];
    const parts = [];
    let rest = abs;
    for (const [name, size] of units) {
      const n = Math.floor(rest / size);
      if (n >= 1) { parts.push(`${n} ${name}${n === 1 ? '' : 's'}`); rest -= n * size; }
      if (parts.length === 2) break;
    }
    return seconds > 0 ? `in ${parts.join(' ')}` : `${parts.join(' ')} ago`;
  }
  function zoneRowText(zone) {
    return `${zone.weekday ? `${String(zone.weekday).slice(0, 3)} ` : ''}${String(zone.local_iso).replace('T', ' ').replace(/([+-]\d{2}:\d{2}|Z)$/, '')} ${zone.abbreviation || ''}`.trim();
  }
  function uuidOptions({ version, count, namespace, name, letters }) {
    return version === 5 ? { version: 5, count: 1, namespace, name, letters } : { version, count, letters };
  }
  function uuidFile(uuids, kind) { return slice().uuidExport(uuids, kind); }
  function caseRows(results) { return CASES.map(([style, label]) => [style, label, results[style] ?? '']); }
  function countRows(data) {
    return [['Characters', data.graphemes], ['Words', data.words], ['Lines', data.lines], ['UTF-8 bytes', data.utf8_bytes], ['Code points', data.code_points], ['Blank lines', data.blank_lines]]
      .map(([label, value]) => [label, Number(value).toLocaleString('en-US')]);
  }

  // ---------------------------------------------------------------- shared pieces
  const tabHost = () => byId('tab-converter');
  function ensurePanel(id, mode, build) {
    let panel = byId(id);
    if (panel) return panel;
    const host = tabHost();
    if (!host) return null;
    panel = el('section', 'ok-devlive'); panel.id = id; panel.hidden = true; panel.dataset.devlive = mode;
    build(panel);
    host.append(panel);
    return panel;
  }
  function head(title, id, about) {
    const wrap = el('div', 'ok-devlive-head');
    const h1 = el('h1', '', title); h1.id = id;
    const details = el('details', 'ok-devlive-about');
    const summary = el('summary', '', 'i'); summary.setAttribute('aria-label', `About ${title}`);
    const pop = el('div', 'ok-devlive-pop'); pop.setAttribute('role', 'note');
    for (const part of about) pop.append(part);
    details.append(summary, pop); wrap.append(h1, details);
    return wrap;
  }
  const note = text => el('p', '', text);
  function dock(label, statusId, controls) {
    const bar = el('footer', 'ok-action-dock'); bar.setAttribute('aria-label', label);
    const status = el('p', 'ok-action-dock__status'); status.id = statusId; status.setAttribute('role', 'status'); status.setAttribute('aria-live', 'polite');
    const box = el('div', 'ok-action-dock__controls'); box.append(...controls);
    bar.append(status, box);
    return bar;
  }
  const setStatus = (id, text, bad = false) => { const node = byId(id); if (!node) return; node.textContent = text || ''; if (bad) node.dataset.devliveTone = 'bad'; else delete node.dataset.devliveTone; };
  async function copy(text, statusId, done = 'Copied.') {
    try { await global.officekitCopyResultText(text); setStatus(statusId, done); }
    catch (_) { setStatus(statusId, 'Could not access the clipboard.', true); }
  }
  async function saveFile(blob, name, statusId) {
    try { await global.officekitDownloadResultBlob(blob, name); setStatus(statusId, `Saved ${name}.`); }
    catch (error) { setStatus(statusId, error?.message || 'The file could not be saved.', true); }
  }
  function select(id, options, label, className = 'ok-devlive-select') {
    const node = el('select', className); node.id = id; node.setAttribute('aria-label', label);
    for (const [value, text] of options) { const option = el('option', '', text); option.value = String(value); node.append(option); }
    return node;
  }
  function showError(id, message) { const node = byId(id); if (!node) return; node.hidden = !message; node.textContent = message || ''; }

  // The shared pieces other view files build with, so every view has the same head, dock and status line.
  const parts = Object.freeze({ el, button, link, head, note, dock, setStatus, copy, saveFile, select, showError, errorLine: id => errorLine(id) });

  // ---------------------------------------------------------------- the strip
  // The converter mode lives in index.html; setConverterMode tells this file through open().
  let currentMode = '';
  function currentViewKey() {
    const mode = currentMode;
    if (mode === 'developer_tools') return /^base64/.test(byId('developer-tools-operation')?.value || '') ? 'base64' : 'hash';
    return VIEWS.find(view => view.mode === mode)?.key || '';
  }
  function openViewByKey(key) {
    const view = VIEWS.find(item => item.key === key);
    if (!view || typeof global.setConverterMode !== 'function') return;
    global.setConverterMode(view.mode);
    if (view.operation) {
      const operation = byId('developer-tools-operation');
      if (operation) { operation.value = view.operation; global.updateDeveloperToolsMode?.(); }
      byId('developer-tools-input')?.focus();
    }
    syncStrip();
    const focus = { json: 'devlive-json-input', url: 'devlive-url-plain', jwt: 'devlive-jwt-input', timestamp: 'devlive-timestamp-input', text: 'devlive-text-input', lines: 'devlive-lines-input', find: 'devlive-find-input', markdown: 'devlive-md-input' }[key];
    if (focus) byId(focus)?.focus();
  }
  function buildStrip() {
    const strip = el('div', 'ok-segmented ok-devlive-seg ok-dev-strip'); strip.setAttribute('role', 'tablist'); strip.setAttribute('aria-label', 'Developer utilities views');
    for (const view of VIEWS) {
      if (!allowed(view)) continue;
      const tab = el('button', 'ok-segment', view.label); tab.type = 'button'; tab.setAttribute('role', 'tab'); tab.dataset.devView = view.key;
      tab.onclick = () => openViewByKey(view.key);
      strip.append(tab);
    }
    strip.addEventListener('keydown', event => {
      if (event.key !== 'ArrowRight' && event.key !== 'ArrowLeft') return;
      const tabs = [...strip.querySelectorAll('[role="tab"]')];
      const index = tabs.indexOf(doc.activeElement);
      if (index < 0) return;
      event.preventDefault();
      const next = tabs[(index + (event.key === 'ArrowRight' ? 1 : tabs.length - 1)) % tabs.length];
      next.focus(); next.click();
    });
    return strip;
  }
  // Puts the strip under the heading row of the panel that shows now, and marks the open view.
  function syncStrip() {
    const mode = currentMode;
    const panelId = MODE_PANEL[mode];
    const panel = panelId ? byId(panelId) : null;
    for (const old of doc.querySelectorAll('.ok-dev-strip')) if (!panel || !panel.contains(old)) old.remove();
    if (!panel) return;
    let strip = panel.querySelector(':scope > .ok-dev-strip');
    if (!strip) {
      strip = buildStrip();
      const anchor = panel.querySelector(':scope > .ok-devlive-head');
      if (anchor) anchor.after(strip); else panel.prepend(strip);
    }
    const key = currentViewKey();
    for (const tab of strip.querySelectorAll('[role="tab"]')) {
      const on = tab.dataset.devView === key;
      tab.setAttribute('aria-selected', String(on)); tab.tabIndex = on ? 0 : -1;
    }
  }

  // ---------------------------------------------------------------- Timestamp
  const ts = { zones: loadZones(), known: [], local: '', data: null, token: 0, parsed: null };
  const localZone = () => ts.local || Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';
  function buildTimestamp(panel) {
    panel.setAttribute('aria-labelledby', 'devlive-timestamp-title');
    const input = el('input', 'ok-devlive-ts-input'); input.id = 'devlive-timestamp-input'; input.type = 'text'; input.autocomplete = 'off'; input.spellcheck = false; input.maxLength = 64;
    input.setAttribute('aria-label', 'Time to convert'); input.placeholder = 'Seconds, milliseconds, microseconds or a date';
    const unit = el('span', 'ok-devlive-hint'); unit.id = 'devlive-timestamp-unit';
    const bar = el('div', 'ok-dev-ts-line'); bar.append(input, unit, link('Now', 'devlive-timestamp-now', fillNow));
    const err = el('p', 'ok-devlive-bad ok-devlive-hint'); err.id = 'devlive-timestamp-error'; err.hidden = true; err.setAttribute('role', 'alert'); err.setAttribute('data-officekit-no-bug-report', 'true');
    const card = el('div', 'ok-devlive-card'); card.id = 'devlive-timestamp-card'; card.hidden = true;
    const table = el('table', 'ok-devlive-table'); const body = el('tbody'); body.id = 'devlive-timestamp-rows'; table.append(body); card.append(table);
    const adder = el('div', 'ok-dev-ts-add'); adder.id = 'devlive-timestamp-adder';
    const zoneInput = el('input', 'ok-devlive-select'); zoneInput.id = 'devlive-timestamp-zone'; zoneInput.type = 'text'; zoneInput.hidden = true; zoneInput.setAttribute('list', 'devlive-timestamp-zones'); zoneInput.setAttribute('aria-label', 'Time zone name'); zoneInput.placeholder = 'For example Asia/Tokyo';
    const list = el('datalist'); list.id = 'devlive-timestamp-zones';
    const addLink = link('+ Add time zone', 'devlive-timestamp-add', () => { zoneInput.hidden = false; addLink.hidden = true; zoneInput.focus(); });
    zoneInput.addEventListener('keydown', event => {
      if (event.key === 'Enter') { event.preventDefault(); commitZone(); }
      else if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); closeZoneInput(); }
    });
    zoneInput.addEventListener('blur', () => { if (!zoneInput.value.trim()) closeZoneInput(); });
    adder.append(addLink, zoneInput, list);
    const aboutNote = note('Any format in, every format out. The time zones you add are remembered on this Mac. What you type is never saved.');
    const body2 = el('div', 'ok-devlive-body'); body2.append(bar, err, card, adder);
    panel.append(head('Developer utilities', 'devlive-timestamp-title', [aboutNote]), body2,
      dock('Timestamp actions', 'devlive-timestamp-status', [Object.assign(button('Copy UTC', 'devlive-timestamp-copy'), { disabled: true, onclick: () => ts.data && copy(ts.data.instant_utc, 'devlive-timestamp-status', 'UTC time copied.') })]));
    input.addEventListener('input', debounce(runTimestamp));
    loadKnownZones();
  }
  function closeZoneInput() { const input = byId('devlive-timestamp-zone'); input.hidden = true; input.value = ''; byId('devlive-timestamp-add').hidden = ts.zones.length >= MAX_ZONES; byId('devlive-timestamp-add').focus?.(); }
  async function loadKnownZones() {
    try {
      const data = await slice().getJson('/api/developer/time-zones');
      if (Array.isArray(data.zones)) ts.known = data.zones;
      if (typeof data.local_zone === 'string') ts.local = data.local_zone;
      const list = byId('devlive-timestamp-zones'); if (list) { list.replaceChildren(); for (const zone of ts.known) { const option = el('option'); option.value = zone; list.append(option); } }
      if (ts.parsed) runTimestamp();
    } catch (_) { /* the list is only a convenience; typed names are still checked by the engine */ }
  }
  function commitZone() {
    const input = byId('devlive-timestamp-zone');
    const zone = input.value.trim();
    if (!zone) { closeZoneInput(); return; }
    const canonical = ts.known.find(name => name.toLowerCase() === zone.toLowerCase()) || zone;
    if (!ZONE_PATTERN.test(canonical) || (ts.known.length && !ts.known.includes(canonical))) { setStatus('devlive-timestamp-status', `"${zone}" is not a time zone name. Try a city such as Asia/Tokyo.`, true); return; }
    if (canonical === localZone() || canonical === 'UTC' || ts.zones.includes(canonical)) { setStatus('devlive-timestamp-status', 'That time zone is already shown.'); closeZoneInput(); return; }
    if (ts.zones.length >= MAX_ZONES) { setStatus('devlive-timestamp-status', `Up to ${MAX_ZONES} time zones.`, true); return; }
    ts.zones.push(canonical); saveZones(ts.zones); closeZoneInput(); runTimestamp();
  }
  function removeZone(zone) { ts.zones = ts.zones.filter(name => name !== zone); saveZones(ts.zones); byId('devlive-timestamp-add').hidden = false; runTimestamp(); }
  function fillNow() { const input = byId('devlive-timestamp-input'); input.value = String(Math.floor(Date.now() / 1000)); runTimestamp(); input.focus(); }
  function tsRow(label, value, copyable, removeName) {
    const tr = el('tr'); tr.append(el('td', 'key', label), el('td', 'mono', value));
    const act = el('td', 'act');
    if (copyable) { const copyLink = el('button', 'ok-row-action', 'Copy'); copyLink.type = 'button'; copyLink.setAttribute('aria-label', `Copy ${label}`); copyLink.onclick = () => copy(value, 'devlive-timestamp-status', `${label} copied.`); act.append(copyLink); }
    if (removeName) { const rm = el('button', 'ok-row-action', 'Remove'); rm.type = 'button'; rm.setAttribute('aria-label', `Remove ${removeName}`); rm.onclick = () => removeZone(removeName); act.append(rm); }
    tr.append(act);
    return tr;
  }
  async function runTimestamp() {
    const token = ++ts.token;
    const raw = byId('devlive-timestamp-input').value;
    const card = byId('devlive-timestamp-card'); const copyButton = byId('devlive-timestamp-copy');
    ts.data = null; ts.parsed = null; copyButton.disabled = true;
    byId('devlive-timestamp-unit').textContent = '';
    if (!raw.trim()) { card.hidden = true; showError('devlive-timestamp-error', ''); setStatus('devlive-timestamp-status', ''); return; }
    const parsed = detectTimestamp(raw);
    if (!parsed) { card.hidden = true; showError('devlive-timestamp-error', 'This is not a time OfficeKit can read. Try seconds like 1733307200, or a date like 2026-12-04 15:00.'); return; }
    ts.parsed = parsed;
    byId('devlive-timestamp-unit').textContent = `· ${parsed.unit}`;
    const local = localZone();
    const targets = [...new Set([local, ...ts.zones])];
    try {
      const results = await Promise.all(zoneChunks(targets).map(chunk => {
        const request = slice().timestampRequest({ value: parsed.value, inputType: parsed.inputType, sourceZone: local, fold: 'earlier', targetZones: chunk });
        return slice().postJson(request.path, request.body, slice().MESSAGES.timestamp).then(slice().expectObject);
      }));
      if (token !== ts.token) return;
      const data = results[0];
      data.conversions = results.flatMap(item => item.conversions);
      ts.data = data;
      showError('devlive-timestamp-error', '');
      renderTimestamp(data, local);
      copyButton.disabled = false;
      setStatus('devlive-timestamp-status', 'Converted on this Mac');
    } catch (error) {
      if (token !== ts.token) return;
      card.hidden = true;
      showError('devlive-timestamp-error', error?.message || slice().MESSAGES.timestamp);
    }
  }
  // A row that is already there keeps its buttons: replacing them would swallow a click in progress.
  function showRows(body, rows) {
    // By label: icons are added to the buttons later, so the nodes themselves never compare equal.
    const labels = act => [...act.children].map(node => node.getAttribute('aria-label')).join('|');
    rows.forEach((row, index) => {
      const old = body.children[index];
      if (!old) { body.append(row); return; }
      const [oldKey, oldValue, oldAct] = old.children; const [key, value, act] = row.children;
      if (oldKey.textContent !== key.textContent || labels(oldAct) !== labels(act)) { old.replaceWith(row); return; }
      oldValue.textContent = value.textContent;
      [...act.children].forEach((next, at) => { oldAct.children[at].onclick = next.onclick; });
    });
    while (body.children.length > rows.length) body.lastElementChild.remove();
  }
  function renderTimestamp(data, local) {
    const rows = [];
    const byZone = new Map(data.conversions.map(item => [item.zone, item]));
    const mine = byZone.get(local);
    if (mine) rows.push(tsRow(`Your time (${mine.abbreviation})`, zoneRowText(mine), true));
    rows.push(tsRow('UTC', data.instant_utc, true));
    for (const zone of ts.zones) { const item = byZone.get(zone); if (item) rows.push(tsRow(zone.split('/').pop().replaceAll('_', ' '), zoneRowText(item), true, zone)); }
    rows.push(tsRow('Milliseconds', data.unix_milliseconds, true));
    rows.push(tsRow('Relative', relativeText(Date.parse(data.instant_utc), Date.now()), false));
    showRows(byId('devlive-timestamp-rows'), rows);
    byId('devlive-timestamp-card').hidden = false;
    byId('devlive-timestamp-add').hidden = ts.zones.length >= MAX_ZONES;
  }

  // ---------------------------------------------------------------- Text
  const tx = { token: 0, counts: null, cases: {}, transforms: {}, highlight: '', locale: 'root' };
  function buildText(panel) {
    panel.setAttribute('aria-labelledby', 'devlive-text-title');
    const locale = select('devlive-text-locale', LOCALES, 'Language for casing', 'ok-devlive-select');
    locale.onchange = () => { tx.locale = locale.value; runText(); };
    const label = el('label', 'ok-devlive-hint', 'Language for casing '); label.append(locale);
    const about = [note('Counts and every case style update as you type, on this Mac. Text is never saved.'), label, note('Turkish and Azeri change how i and I are cased.')];
    const area = el('textarea'); area.id = 'devlive-text-input'; area.spellcheck = false; area.maxLength = 1048576; area.placeholder = 'Type or paste text';
    const field = el('div', 'ok-devlive-field'); const fl = el('label', '', 'Text'); fl.setAttribute('for', 'devlive-text-input'); field.append(fl, area);
    const counts = el('div', 'ok-devlive-card'); counts.id = 'devlive-text-counts'; counts.hidden = true;
    const ct = el('table', 'ok-devlive-table'); const cb = el('tbody'); cb.id = 'devlive-text-count-rows'; ct.append(cb); counts.append(ct);
    const cases = el('div', 'ok-devlive-card'); cases.id = 'devlive-text-cases'; cases.hidden = true;
    const kt = el('table', 'ok-devlive-table'); const kb = el('tbody'); kb.id = 'devlive-text-case-rows'; kt.append(kb); cases.append(kt);
    const transforms = el('div', 'ok-devlive-card'); transforms.id = 'devlive-text-transforms'; transforms.hidden = true;
    const tt = el('table', 'ok-devlive-table'); const tb = el('tbody'); tb.id = 'devlive-text-transform-rows'; tt.append(tb); transforms.append(tt);
    const err = el('p', 'ok-devlive-bad ok-devlive-hint'); err.id = 'devlive-text-error'; err.hidden = true; err.setAttribute('role', 'alert'); err.setAttribute('data-officekit-no-bug-report', 'true');
    // Empty state: placeholder text is a fixed string in this file, so nothing is requested.
    const empty = el('p', 'ok-devlive-hint'); empty.id = 'devlive-text-placeholder';
    const paragraphs = select('devlive-text-paragraphs', PLACEHOLDER_COUNTS.map(n => [n, n === 1 ? '1 paragraph' : `${n} paragraphs`]), 'How many paragraphs'); paragraphs.value = String(PLACEHOLDER_DEFAULT);
    empty.append(link('Insert placeholder text', 'devlive-text-insert-placeholder', insertPlaceholder), el('span', '', ' '), paragraphs);
    field.append(empty);
    const pane = el('div', 'ok-devlive-body'); pane.append(counts, cases, transforms);
    const split = el('div', 'ok-dev-text-split'); split.append(field, pane);
    const body = el('div', 'ok-devlive-body'); body.append(split, err);
    panel.append(head('Developer utilities', 'devlive-text-title', about), body,
      dock('Text actions', 'devlive-text-status', [Object.assign(button('Copy counts', 'devlive-text-copy'), { disabled: true, onclick: () => tx.counts && copy(slice().analysisLines(tx.counts), 'devlive-text-status', 'Counts copied.') })]));
    area.addEventListener('input', debounce(runText));
  }
  function insertPlaceholder() {
    const area = byId('devlive-text-input');
    if (!area) return;
    const count = Number(byId('devlive-text-paragraphs')?.value) || PLACEHOLDER_DEFAULT;
    area.value = PLACEHOLDER_PARAGRAPHS.slice(0, count).join('\n\n');
    area.focus();
    runText();
  }
  async function runText() {
    const token = ++tx.token;
    const text = byId('devlive-text-input').value;
    const copyButton = byId('devlive-text-copy');
    byId('devlive-text-placeholder').hidden = Boolean(text);
    if (!text) { tx.counts = null; byId('devlive-text-counts').hidden = true; byId('devlive-text-cases').hidden = true; byId('devlive-text-transforms').hidden = true; copyButton.disabled = true; showError('devlive-text-error', ''); setStatus('devlive-text-status', ''); return; }
    try {
      const analysisRequest = slice().textAnalysisRequest(text);
      const requests = CASES.map(([style]) => { const r = slice().textCaseRequest({ text, style, locale: tx.locale }); return slice().postJson(r.path, r.body, slice().MESSAGES.textInput).then(data => [style, String(slice().expectObject(data).result ?? '')]); });
      const transformRequests = TRANSFORM_ROWS.map(([kind]) => { const r = slice().textTransformRequest({ text, transform: kind }); return slice().postJson(r.path, r.body, slice().MESSAGES.textInput).then(data => [kind, slice().expectTextTransform(data).result]); });
      const [analysis, ...pairs] = await Promise.all([slice().postJson(analysisRequest.path, analysisRequest.body, slice().MESSAGES.textInput), ...requests, ...transformRequests]);
      if (token !== tx.token) return;
      tx.counts = slice().expectObject(analysis);
      tx.cases = Object.fromEntries(pairs.slice(0, CASES.length));
      tx.transforms = Object.fromEntries(pairs.slice(CASES.length));
      showError('devlive-text-error', '');
      renderText();
      copyButton.disabled = false;
      setStatus('devlive-text-status', 'Counted on this Mac');
    } catch (error) {
      if (token !== tx.token) return;
      showError('devlive-text-error', error?.message || slice().MESSAGES.textInput);
    }
  }
  function valueRow(label, value, key) {
    const flat = value.replace(/\s*\n\s*/g, ' ↵ ');
    const tr = el('tr'); const preview = el('td', 'mono ok-dev-case-val', flat.length > 120 ? `${flat.slice(0, 120)}…` : flat);
    const act = el('td', 'act'); const copyLink = el('button', 'ok-row-action', 'Copy'); copyLink.type = 'button'; copyLink.setAttribute('aria-label', `Copy ${label}`);
    copyLink.onclick = () => copy(value, 'devlive-text-status', `${label} copied.`); act.append(copyLink);
    tr.append(el('td', 'key', label), preview, act);
    if (key) tr.dataset.transform = key;
    if (key && key === tx.highlight) tr.dataset.highlight = 'true';
    return tr;
  }
  function renderText() {
    const cb = byId('devlive-text-count-rows'); cb.replaceChildren();
    for (const [label, value] of countRows(tx.counts)) { const tr = el('tr'); tr.append(el('td', 'key', label), el('td', 'mono', value)); cb.append(tr); }
    const kb = byId('devlive-text-case-rows'); kb.replaceChildren();
    for (const [, label, value] of caseRows(tx.cases)) kb.append(valueRow(label, value));
    const tb = byId('devlive-text-transform-rows'); tb.replaceChildren();
    for (const [key, label] of TRANSFORM_ROWS) tb.append(valueRow(label, String(tx.transforms?.[key] ?? ''), key));
    byId('devlive-text-counts').hidden = false; byId('devlive-text-cases').hidden = false; byId('devlive-text-transforms').hidden = false;
  }
  // A launcher preset marks one transformation row; it stays marked until another preset arrives.
  function highlightTransform(key) {
    if (!TRANSFORM_ROWS.some(([name]) => name === key)) return;
    tx.highlight = key;
    for (const row of byId('devlive-text-transform-rows')?.querySelectorAll('tr') || []) {
      if (row.dataset.transform === key) { row.dataset.highlight = 'true'; row.scrollIntoView?.({ block: 'nearest' }); } else delete row.dataset.highlight;
    }
  }

  // ---------------------------------------------------------------- Lines
  const ln = { token: 0, data: null };
  function lineOptions() {
    return {
      trim: Boolean(byId('devlive-lines-trim')?.checked),
      removeEmpty: Boolean(byId('devlive-lines-empty')?.checked),
      dedupe: Boolean(byId('devlive-lines-dedupe')?.checked),
      ignoreCase: Boolean(byId('devlive-lines-ignore-case')?.checked),
      sort: byId('devlive-lines-sort')?.value || 'none',
      then: byId('devlive-lines-then')?.value || 'keep',
    };
  }
  // The engine always applies the steps in this order; the line says so in words.
  function appliedSteps(options) {
    const steps = [];
    if (options.trim) steps.push('trim');
    if (options.removeEmpty) steps.push('remove empty');
    if (options.dedupe) steps.push(options.ignoreCase ? 'remove duplicates (ignore case)' : 'remove duplicates');
    const sortWords = { asc: 'sort A to Z', desc: 'sort Z to A', natural: 'sort naturally', length: 'sort by length' };
    if (sortWords[options.sort]) steps.push(sortWords[options.sort]);
    if (options.then === 'reverse' || options.then === 'shuffle') steps.push(options.then);
    return steps.length ? `Applied: ${steps.join(' → ')}` : 'Nothing applied yet. Choose an option.';
  }
  function checkbox(id, label, onchange, checked = false) {
    const wrap = el('label', 'ok-devlive-hint ok-dev-check');
    const box = el('input'); box.type = 'checkbox'; box.id = id; box.checked = checked;
    box.addEventListener('change', onchange);
    wrap.append(box, el('span', '', ` ${label}`));
    return wrap;
  }
  function textField(id, label, placeholder) {
    const area = el('textarea'); area.id = id; area.spellcheck = false; area.maxLength = 1048576; area.placeholder = placeholder;
    const field = el('div', 'ok-devlive-field'); const fl = el('label', '', label); fl.setAttribute('for', id); field.append(fl, area);
    return [field, area];
  }
  function errorLine(id) {
    const err = el('p', 'ok-devlive-bad ok-devlive-hint'); err.id = id; err.hidden = true; err.setAttribute('role', 'alert'); err.setAttribute('data-officekit-no-bug-report', 'true');
    return err;
  }
  function buildLines(panel) {
    panel.setAttribute('aria-labelledby', 'devlive-lines-title');
    const run = debounce(runLines);
    const rerun = () => { syncLineOptions(); runLines(); };
    const options = el('div', 'ok-devlive-head ok-dev-lines-options');
    const ignore = checkbox('devlive-lines-ignore-case', 'ignore case', rerun); ignore.id = 'devlive-lines-ignore-case-wrap'; ignore.querySelector('input').disabled = true;
    const sortWrap = el('label', 'ok-devlive-hint', 'Sort '); const sort = select('devlive-lines-sort', LINE_SORTS, 'Sort lines'); sort.addEventListener('change', rerun); sortWrap.append(sort);
    const thenWrap = el('label', 'ok-devlive-hint', 'then '); const then = select('devlive-lines-then', LINE_THENS, 'Then'); then.addEventListener('change', rerun); thenWrap.append(then);
    options.append(checkbox('devlive-lines-trim', 'Trim spaces', rerun), checkbox('devlive-lines-empty', 'Remove empty lines', rerun), checkbox('devlive-lines-dedupe', 'Remove duplicates', rerun), ignore, sortWrap, thenWrap);
    const applied = el('p', 'ok-devlive-hint'); applied.id = 'devlive-lines-applied'; applied.textContent = appliedSteps(lineOptions());
    const [field, area] = textField('devlive-lines-input', 'Lines', 'Type or paste lines');
    const result = el('pre', 'ok-devlive-code ok-dev-lines-result'); result.id = 'devlive-lines-result'; result.tabIndex = 0; result.setAttribute('aria-label', 'Result');
    const resultField = el('div', 'ok-devlive-field'); resultField.append(el('p', 'ok-devlive-hint', 'Result'), result);
    const split = el('div', 'ok-dev-text-split'); split.append(field, resultField);
    const body = el('div', 'ok-devlive-body'); body.append(applied, split, errorLine('devlive-lines-error'));
    const download = Object.assign(button('Download .txt', 'devlive-lines-download', 'btn btn-secondary'), { disabled: true, onclick: () => ln.data && saveFile(new Blob([`${ln.data.result}\n`], { type: 'text/plain;charset=utf-8' }), 'lines.txt', 'devlive-lines-status') });
    const copyButton = Object.assign(button('Copy result', 'devlive-lines-copy'), { disabled: true, onclick: () => ln.data && copy(ln.data.result, 'devlive-lines-status', 'Result copied.') });
    panel.append(head('Developer utilities', 'devlive-lines-title', [note('Trim, remove empty lines and duplicates, sort, then reverse or shuffle, always in that order. Runs on this Mac; nothing is saved.')]), options, body,
      dock('Lines actions', 'devlive-lines-status', [download, copyButton]));
    area.addEventListener('input', run);
  }
  function syncLineOptions() {
    // Disabled, not hidden, so the controls after it stay where they are.
    const ignore = byId('devlive-lines-ignore-case');
    if (ignore) ignore.disabled = !byId('devlive-lines-dedupe')?.checked && (byId('devlive-lines-sort')?.value || 'none') === 'none';
    const applied = byId('devlive-lines-applied');
    if (applied) applied.textContent = appliedSteps(lineOptions());
  }
  async function runLines() {
    const token = ++ln.token;
    const text = byId('devlive-lines-input').value;
    const result = byId('devlive-lines-result');
    ln.data = null; byId('devlive-lines-copy').disabled = true; byId('devlive-lines-download').disabled = true;
    if (!text) { result.textContent = ''; showError('devlive-lines-error', ''); setStatus('devlive-lines-status', ''); return; }
    try {
      const request = slice().lineOperationsRequest({ text, ...lineOptions() });
      const data = slice().expectLineOperations(await slice().postJson(request.path, request.body, slice().MESSAGES.textInput));
      if (token !== ln.token) return;
      ln.data = data; result.textContent = data.result;
      showError('devlive-lines-error', '');
      byId('devlive-lines-copy').disabled = false; byId('devlive-lines-download').disabled = false;
      const removed = [data.removed_empty ? `${data.removed_empty.toLocaleString('en-US')} empty` : '', data.removed_duplicates ? `${data.removed_duplicates.toLocaleString('en-US')} duplicate${data.removed_duplicates === 1 ? '' : 's'}` : ''].filter(Boolean);
      setStatus('devlive-lines-status', `${data.lines_in.toLocaleString('en-US')} lines in, ${data.lines_out.toLocaleString('en-US')} out${removed.length ? ` · removed ${removed.join(' and ')}` : ''}`);
    } catch (error) {
      if (token !== ln.token) return;
      result.textContent = '';
      showError('devlive-lines-error', error?.message || slice().MESSAGES.textInput);
    }
  }

  // ---------------------------------------------------------------- Find
  const fd = { token: 0, mode: 'replace', replaced: null, extracted: null };
  function findTab(mode, label) {
    const tab = el('button', 'ok-segment', label); tab.type = 'button'; tab.id = `devlive-find-mode-${mode}`; tab.setAttribute('role', 'tab');
    tab.setAttribute('aria-selected', String(mode === fd.mode));
    tab.onclick = () => setFindMode(mode);
    return tab;
  }
  function buildFind(panel) {
    panel.setAttribute('aria-labelledby', 'devlive-find-title');
    const run = debounce(runFind);
    const tabs = el('div', 'ok-segmented ok-devlive-seg'); tabs.setAttribute('role', 'tablist'); tabs.setAttribute('aria-label', 'Find mode');
    tabs.append(findTab('replace', 'Replace'), findTab('extract', 'Extract'));
    const query = el('input', 'ok-devlive-select'); query.id = 'devlive-find-query'; query.type = 'text'; query.autocomplete = 'off'; query.spellcheck = false; query.maxLength = 4096; query.placeholder = 'Find'; query.setAttribute('aria-label', 'Find');
    const replacement = el('input', 'ok-devlive-select'); replacement.id = 'devlive-find-replacement'; replacement.type = 'text'; replacement.autocomplete = 'off'; replacement.spellcheck = false; replacement.maxLength = 4096; replacement.placeholder = 'Replace with ($1 for a group)'; replacement.setAttribute('aria-label', 'Replace with');
    query.addEventListener('input', run); replacement.addEventListener('input', run);
    const replaceRow = el('div', 'ok-devlive-head ok-dev-find-row'); replaceRow.id = 'devlive-find-replace-options';
    replaceRow.append(query, replacement, checkbox('devlive-find-pattern-toggle', 'Pattern', runFind), checkbox('devlive-find-match-case', 'Match case', runFind), checkbox('devlive-find-whole-words', 'Whole words', runFind));
    const kind = select('devlive-find-kind', EXTRACT_KINDS, 'What to extract'); kind.addEventListener('change', () => { syncFindFields(); runFind(); });
    const pattern = el('input', 'ok-devlive-select'); pattern.id = 'devlive-find-pattern'; pattern.type = 'text'; pattern.autocomplete = 'off'; pattern.spellcheck = false; pattern.maxLength = 4096; pattern.placeholder = 'Pattern, for example \\d{4}'; pattern.setAttribute('aria-label', 'Pattern'); pattern.hidden = true;
    pattern.addEventListener('input', run);
    const extractRow = el('div', 'ok-devlive-head ok-dev-find-row'); extractRow.id = 'devlive-find-extract-options'; extractRow.hidden = true;
    // The pattern field comes last: showing it moves nothing else.
    extractRow.append(kind, checkbox('devlive-find-unique', 'Remove duplicates', runFind, true), checkbox('devlive-find-sort', 'Sort', runFind), pattern);
    const fieldError = errorLine('devlive-find-error');
    const [field, area] = textField('devlive-find-input', 'Text', 'Type or paste text');
    area.addEventListener('input', run);
    const count = el('p', 'ok-devlive-hint'); count.id = 'devlive-find-count';
    const marks = el('pre', 'ok-devlive-code ok-dev-find-marks'); marks.id = 'devlive-find-marks'; marks.setAttribute('aria-label', 'Matches');
    const result = el('pre', 'ok-devlive-code'); result.id = 'devlive-find-result'; result.tabIndex = 0; result.setAttribute('aria-label', 'Result');
    const replaceOut = el('div', 'ok-devlive-body'); replaceOut.id = 'devlive-find-replace-out'; replaceOut.append(el('p', 'ok-devlive-hint', 'Matches'), marks, el('p', 'ok-devlive-hint', 'Result'), result);
    const list = el('pre', 'ok-devlive-code'); list.id = 'devlive-find-list'; list.tabIndex = 0; list.setAttribute('aria-label', 'Found items');
    const extractOut = el('div', 'ok-devlive-body'); extractOut.id = 'devlive-find-extract-out'; extractOut.hidden = true; extractOut.append(list);
    const out = el('div', 'ok-devlive-field'); out.append(count, replaceOut, extractOut);
    const split = el('div', 'ok-dev-text-split'); split.append(field, out);
    const hint = el('p', 'ok-devlive-hint', 'Patterns stop after 1 second; text up to 1 MiB.');
    const body = el('div', 'ok-devlive-body'); body.append(tabs, replaceRow, extractRow, fieldError, split, hint);
    const download = Object.assign(button('Download .txt', 'devlive-find-download', 'btn btn-secondary'), { disabled: true, onclick: () => { const text = findOutput(); if (text !== null) saveFile(new Blob([`${text}\n`], { type: 'text/plain;charset=utf-8' }), fd.mode === 'replace' ? 'replaced.txt' : 'extracted.txt', 'devlive-find-status'); } });
    const copyButton = Object.assign(button('Copy result', 'devlive-find-copy'), { disabled: true, onclick: () => { const text = findOutput(); if (text !== null) copy(text, 'devlive-find-status', fd.mode === 'replace' ? 'Result copied.' : 'List copied.'); } });
    panel.append(head('Developer utilities', 'devlive-find-title', [note('Replace words or a pattern, or list every email, link, phone number, number or tag in a text. Runs on this Mac; nothing is saved.')]), body,
      dock('Find actions', 'devlive-find-status', [download, copyButton]));
  }
  function findOutput() {
    if (fd.mode === 'replace') return fd.replaced ? fd.replaced.result : null;
    return fd.extracted ? fd.extracted.items.join('\n') : null;
  }
  function setFindMode(mode) {
    if (mode !== 'replace' && mode !== 'extract') return;
    fd.mode = mode;
    for (const key of ['replace', 'extract']) byId(`devlive-find-mode-${key}`)?.setAttribute('aria-selected', String(key === mode));
    syncFindFields();
    runFind();
  }
  function syncFindFields() {
    const replace = fd.mode === 'replace';
    byId('devlive-find-replace-options').hidden = !replace; byId('devlive-find-replace-out').hidden = !replace;
    byId('devlive-find-extract-options').hidden = replace; byId('devlive-find-extract-out').hidden = replace;
    byId('devlive-find-pattern').hidden = byId('devlive-find-kind').value !== 'pattern';
    byId('devlive-find-copy').textContent = replace ? 'Copy result' : 'Copy list';
  }
  // The matched parts of the text as <mark> elements, built from code-point offsets with textContent only.
  function markNodes(text, spans) {
    const points = Array.from(text);
    const nodes = [];
    let cursor = 0;
    for (const span of spans) {
      if (span.start < cursor || span.end > points.length) break;
      if (span.start > cursor) nodes.push(doc.createTextNode(points.slice(cursor, span.start).join('')));
      nodes.push(el('mark', 'ok-dev-find-mark', points.slice(span.start, span.end).join('')));
      cursor = span.end;
    }
    if (cursor < points.length) nodes.push(doc.createTextNode(points.slice(cursor).join('')));
    return nodes;
  }
  function clearFind() {
    fd.replaced = null; fd.extracted = null;
    byId('devlive-find-copy').disabled = true; byId('devlive-find-download').disabled = true;
    byId('devlive-find-result').textContent = ''; byId('devlive-find-marks').textContent = ''; byId('devlive-find-list').textContent = ''; byId('devlive-find-count').textContent = '';
  }
  async function runFind() {
    const token = ++fd.token;
    const text = byId('devlive-find-input').value;
    clearFind();
    showError('devlive-find-error', '');
    if (!text) { setStatus('devlive-find-status', ''); return; }
    try {
      if (fd.mode === 'replace') {
        const find = byId('devlive-find-query').value;
        if (!find) { setStatus('devlive-find-status', ''); return; }
        const request = slice().textReplaceRequest({ text, find, replace: byId('devlive-find-replacement').value, pattern: byId('devlive-find-pattern-toggle').checked, matchCase: byId('devlive-find-match-case').checked, wholeWords: byId('devlive-find-whole-words').checked });
        const data = slice().expectTextReplace(await slice().postJson(request.path, request.body, slice().MESSAGES.textInput));
        if (token !== fd.token) return;
        fd.replaced = data;
        byId('devlive-find-result').textContent = data.result;
        if (text.length <= MAX_HIGHLIGHT_CHARS) byId('devlive-find-marks').replaceChildren(...markNodes(text, data.spans));
        byId('devlive-find-count').textContent = `${data.matches.toLocaleString('en-US')} match${data.matches === 1 ? '' : 'es'} on ${data.lines_with_matches.toLocaleString('en-US')} line${data.lines_with_matches === 1 ? '' : 's'}${data.spans_truncated ? ' · the first 10,000 are highlighted' : ''}`;
      } else {
        const kind = byId('devlive-find-kind').value;
        if (kind === 'pattern' && !byId('devlive-find-pattern').value) { setStatus('devlive-find-status', ''); return; }
        const request = slice().textExtractRequest({ text, kind, pattern: byId('devlive-find-pattern').value, unique: byId('devlive-find-unique').checked, sort: byId('devlive-find-sort').checked });
        const data = slice().expectTextExtract(await slice().postJson(request.path, request.body, slice().MESSAGES.textInput));
        if (token !== fd.token) return;
        fd.extracted = data;
        byId('devlive-find-list').textContent = data.items.join('\n');
        byId('devlive-find-count').textContent = `${data.total.toLocaleString('en-US')} found, ${data.unique_count.toLocaleString('en-US')} unique`;
      }
      byId('devlive-find-copy').disabled = false; byId('devlive-find-download').disabled = false;
      setStatus('devlive-find-status', 'Done on this Mac');
    } catch (error) {
      if (token !== fd.token) return;
      showError('devlive-find-error', error?.message || slice().MESSAGES.textInput);
    }
  }

  // ---------------------------------------------------------------- launcher presets (TB-11)
  function applyLinePreset(preset) {
    // Each search entry does exactly what it names: start from the defaults, then apply the preset.
    for (const id of ['devlive-lines-trim', 'devlive-lines-empty', 'devlive-lines-dedupe']) byId(id).checked = false;
    byId('devlive-lines-sort').value = 'none';
    byId('devlive-lines-then').value = 'keep';
    for (const [key, id] of [['trim', 'devlive-lines-trim'], ['removeEmpty', 'devlive-lines-empty'], ['dedupe', 'devlive-lines-dedupe']]) {
      if (preset[key] === true) byId(id).checked = true;
    }
    if (LINE_SORTS.some(([value]) => value === preset.sort)) byId('devlive-lines-sort').value = preset.sort;
    if (LINE_THENS.some(([value]) => value === preset.then)) byId('devlive-lines-then').value = preset.then;
    syncLineOptions(); runLines();
  }
  // The shell sends {toolId, slice, converterMode, preset} after it opens a view; only the keys a view knows are applied.
  function applyPreset(preset) {
    if (!preset || typeof preset !== 'object') return;
    if (currentMode === 'dev_find' && byId('devlive-dev-find-panel')) {
      if (preset.kind && EXTRACT_KINDS.some(([value]) => value === preset.kind)) byId('devlive-find-kind').value = preset.kind;
      if (preset.mode === 'replace' || preset.mode === 'extract') setFindMode(preset.mode);
      else if (preset.kind) { syncFindFields(); runFind(); }
    }
    if (currentMode === 'dev_text' && byId('devlive-dev-text-panel')) {
      if (typeof preset.row === 'string') highlightTransform(preset.row);
      if (preset.placeholder === true) byId('devlive-text-insert-placeholder')?.focus();
    }
    if (currentMode === 'dev_lines' && byId('devlive-dev-lines-panel')) applyLinePreset(preset);
    if (currentMode === 'dev_markdown') global.OfficeKitMarkdownView?.applyPreset(preset);
  }
  // Only presets for one of these views (by the destination's converterMode) are ours.
  global.addEventListener?.('officekit:tool-preset', event => {
    const detail = event?.detail;
    if (VIEWS.some(view => view.mode === detail?.converterMode)) applyPreset(detail.preset);
  });

  // ---------------------------------------------------------------- UUID
  const uu = { version: 4, count: 5, uuids: [], token: 0 };
  function buildUuid(panel) {
    panel.setAttribute('aria-labelledby', 'devlive-uuid-title');
    const seg = el('div', 'ok-segmented ok-devlive-seg'); seg.setAttribute('role', 'group'); seg.setAttribute('aria-label', 'UUID version');
    for (const [version, label] of [[4, 'v4 random'], [7, 'v7 time-ordered'], [5, 'v5 from a name']]) {
      const b = el('button', 'ok-segment', label); b.type = 'button'; b.dataset.version = String(version); b.setAttribute('aria-pressed', String(version === uu.version));
      b.onclick = () => { uu.version = version; for (const x of seg.children) x.setAttribute('aria-pressed', String(x === b)); syncUuidFields(); generateUuids(); };
      seg.append(b);
    }
    const countWrap = el('label', 'ok-devlive-hint', 'How many '); countWrap.id = 'devlive-uuid-count-wrap';
    const count = select('devlive-uuid-count', UUID_COUNTS.map(n => [n, n.toLocaleString('en-US')]), 'How many UUIDs'); count.value = String(uu.count); count.onchange = () => { uu.count = Number(count.value); generateUuids(); }; countWrap.append(count);
    const letters = select('devlive-uuid-case', [['lower', 'lowercase'], ['upper', 'UPPERCASE']], 'Letter case'); letters.onchange = generateUuids;
    const row = el('div', 'ok-devlive-head ok-dev-uuid-options'); row.append(seg, countWrap, letters);
    const v5 = el('div', 'ok-dev-uuid-v5'); v5.id = 'devlive-uuid-v5'; v5.hidden = true;
    const ns = select('devlive-uuid-namespace', UUID_NAMESPACES, 'Namespace'); ns.onchange = generateUuids;
    const name = el('input', 'ok-devlive-select'); name.id = 'devlive-uuid-name'; name.type = 'text'; name.maxLength = 1024; name.placeholder = 'Name, for example example.com'; name.setAttribute('aria-label', 'Name'); name.autocomplete = 'off';
    name.addEventListener('input', debounce(generateUuids)); v5.append(ns, name);
    const list = el('pre', 'ok-devlive-code ok-dev-uuid-list'); list.id = 'devlive-uuid-list'; list.tabIndex = 0; list.setAttribute('aria-label', 'Generated UUIDs');
    const err = el('p', 'ok-devlive-bad ok-devlive-hint'); err.id = 'devlive-uuid-error'; err.hidden = true; err.setAttribute('role', 'alert'); err.setAttribute('data-officekit-no-bug-report', 'true');
    const downloads = el('p', 'ok-devlive-hint'); downloads.id = 'devlive-uuid-downloads'; downloads.hidden = true;
    downloads.append(el('span', '', 'More than 20: '), link('Download .txt', 'devlive-uuid-txt', () => saveFile(new Blob([uuidFile(uu.uuids, 'txt')], { type: 'text/plain;charset=utf-8' }), 'uuids.txt', 'devlive-uuid-status')), el('span', '', ' · '), link('Download .csv', 'devlive-uuid-csv', () => saveFile(new Blob([uuidFile(uu.uuids, 'csv')], { type: 'text/csv;charset=utf-8' }), 'uuids.csv', 'devlive-uuid-status')));
    const hint = el('p', 'ok-devlive-hint', 'New ones each time you open this view or press ⌘R. Up to 1,000. Made on this Mac and never saved.');
    const body = el('div', 'ok-devlive-body'); body.append(v5, list, err, downloads, hint);
    panel.append(head('Developer utilities', 'devlive-uuid-title', [note('Generated on this Mac with the same engine as before. A name-based v5 UUID is always the same for the same namespace and name.')]), row, body,
      dock('UUID actions', 'devlive-uuid-status', [Object.assign(button('Copy UUIDs', 'devlive-uuid-copy'), { disabled: true, onclick: () => uu.uuids.length && copy(`${uu.uuids.join('\n')}\n`, 'devlive-uuid-status', `Copied ${uu.uuids.length === 1 ? '1 UUID' : `${uu.uuids.length.toLocaleString('en-US')} UUIDs`}.`) })]));
  }
  function syncUuidFields() {
    const v5 = uu.version === 5;
    byId('devlive-uuid-v5').hidden = !v5; byId('devlive-uuid-count-wrap').hidden = v5;
  }
  async function generateUuids() {
    const token = ++uu.token;
    const list = byId('devlive-uuid-list'); const copyButton = byId('devlive-uuid-copy');
    const letters = byId('devlive-uuid-case').value;
    try {
      if (uu.version === 5 && !byId('devlive-uuid-name').value) { uu.uuids = []; list.textContent = ''; copyButton.disabled = true; copyButton.textContent = 'Copy UUID'; byId('devlive-uuid-downloads').hidden = true; showError('devlive-uuid-error', 'Type a name to make a v5 UUID.'); return; }
      const options = uuidOptions({ version: uu.version, count: uu.count, namespace: byId('devlive-uuid-namespace').value, name: byId('devlive-uuid-name').value, letters });
      const request = slice().uuidRequest(options);
      const data = slice().parseUuidResponse(await slice().postJson(request.path, request.body, slice().MESSAGES.uuid));
      if (token !== uu.token) return;
      uu.uuids = data.uuids; list.textContent = data.uuids.join('\n');
      showError('devlive-uuid-error', '');
      copyButton.disabled = false; copyButton.textContent = data.uuids.length === 1 ? 'Copy UUID' : `Copy ${data.uuids.length.toLocaleString('en-US')} UUIDs`;
      byId('devlive-uuid-downloads').hidden = data.uuids.length <= UUID_DOWNLOAD_OVER;
      setStatus('devlive-uuid-status', 'Made on this Mac');
    } catch (error) {
      if (token !== uu.token) return;
      showError('devlive-uuid-error', error?.message || slice().MESSAGES.uuid);
    }
  }

  // ---------------------------------------------------------------- opening
  const PANELS = { dev_timestamp: ['devlive-dev-timestamp-panel', buildTimestamp], dev_text: ['devlive-dev-text-panel', buildText], dev_uuid: ['devlive-dev-uuid-panel', buildUuid],
    dev_lines: ['devlive-dev-lines-panel', buildLines], dev_find: ['devlive-dev-find-panel', buildFind],
    // The Markdown view is its own file (assets/officekit-markdown-view.js), looked up when the view opens.
    dev_markdown: ['devlive-dev-markdown-panel', panel => global.OfficeKitMarkdownView?.build(panel, parts)] };
  function open(mode) {
    currentMode = mode;
    hideOthers(mode);
    const entry = PANELS[mode];
    if (entry) {
      const panel = ensurePanel(entry[0], mode, entry[1]);
      if (panel) panel.hidden = false;
      if (mode === 'dev_uuid') { syncUuidFields(); generateUuids(); }
      if (mode === 'dev_timestamp' && byId('devlive-timestamp-input') && !byId('devlive-timestamp-input').value) { byId('devlive-timestamp-input').value = String(Math.floor(Date.now() / 1000)); runTimestamp(); }
    }
    syncStrip();
  }
  // Hides these views when another converter mode shows.
  function hideOthers(mode) { for (const [key, [id]] of Object.entries(PANELS)) { const panel = byId(id); if (panel && key !== mode) panel.hidden = true; } }
  doc.addEventListener('keydown', event => {
    if (currentMode !== 'dev_uuid' || !(event.metaKey || event.ctrlKey) || event.key.toLowerCase() !== 'r') return;
    const panel = byId('devlive-dev-uuid-panel');
    if (!panel || panel.hidden || byId('tab-converter')?.classList.contains('hidden')) return;
    event.preventDefault(); generateUuids();
  });

  global.OfficeKitDevViews = Object.freeze({ open, hideOthers, syncStrip, VIEWS, detectTimestamp, loadZones, saveZones, zoneChunks, relativeText, zoneRowText, uuidOptions, caseRows, countRows, MAX_ZONES, ZONES_KEY,
    appliedSteps, applyPreset, PLACEHOLDER_PARAGRAPHS, TRANSFORM_ROWS });
})(window);
