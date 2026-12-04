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
    { key: 'uuid', label: 'UUID', mode: 'dev_uuid', tool: 'uuid_generator' },
  ]);
  const MODE_PANEL = Object.freeze({ json_formatter: 'devlive-json-formatter-panel', url_codec: 'devlive-url-codec-panel', jwt_inspector: 'devlive-jwt-inspector-panel', developer_tools: 'developer-tools-panel',
    dev_timestamp: 'devlive-dev-timestamp-panel', dev_text: 'devlive-dev-text-panel', dev_uuid: 'devlive-dev-uuid-panel' });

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
    const focus = { json: 'devlive-json-input', url: 'devlive-url-plain', jwt: 'devlive-jwt-input', timestamp: 'devlive-timestamp-input', text: 'devlive-text-input' }[key];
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
  function renderTimestamp(data, local) {
    const body = byId('devlive-timestamp-rows'); body.replaceChildren();
    const byZone = new Map(data.conversions.map(item => [item.zone, item]));
    const mine = byZone.get(local);
    if (mine) body.append(tsRow(`Your time (${mine.abbreviation})`, zoneRowText(mine), true));
    body.append(tsRow('UTC', data.instant_utc, true));
    for (const zone of ts.zones) { const item = byZone.get(zone); if (item) body.append(tsRow(zone.split('/').pop().replaceAll('_', ' '), zoneRowText(item), true, zone)); }
    body.append(tsRow('Milliseconds', data.unix_milliseconds, true));
    body.append(tsRow('Relative', relativeText(Date.parse(data.instant_utc), Date.now()), false));
    byId('devlive-timestamp-card').hidden = false;
    byId('devlive-timestamp-add').hidden = ts.zones.length >= MAX_ZONES;
  }

  // ---------------------------------------------------------------- Text
  const tx = { token: 0, counts: null, cases: {}, locale: 'root' };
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
    const err = el('p', 'ok-devlive-bad ok-devlive-hint'); err.id = 'devlive-text-error'; err.hidden = true; err.setAttribute('role', 'alert'); err.setAttribute('data-officekit-no-bug-report', 'true');
    const pane = el('div', 'ok-devlive-body'); pane.append(counts, cases);
    const split = el('div', 'ok-dev-text-split'); split.append(field, pane);
    const body = el('div', 'ok-devlive-body'); body.append(split, err);
    panel.append(head('Developer utilities', 'devlive-text-title', about), body,
      dock('Text actions', 'devlive-text-status', [Object.assign(button('Copy counts', 'devlive-text-copy'), { disabled: true, onclick: () => tx.counts && copy(slice().analysisLines(tx.counts), 'devlive-text-status', 'Counts copied.') })]));
    area.addEventListener('input', debounce(runText));
  }
  async function runText() {
    const token = ++tx.token;
    const text = byId('devlive-text-input').value;
    const copyButton = byId('devlive-text-copy');
    if (!text) { tx.counts = null; byId('devlive-text-counts').hidden = true; byId('devlive-text-cases').hidden = true; copyButton.disabled = true; showError('devlive-text-error', ''); setStatus('devlive-text-status', ''); return; }
    try {
      const analysisRequest = slice().textAnalysisRequest(text);
      const requests = CASES.map(([style]) => { const r = slice().textCaseRequest({ text, style, locale: tx.locale }); return slice().postJson(r.path, r.body, slice().MESSAGES.textInput).then(data => [style, String(slice().expectObject(data).result ?? '')]); });
      const [analysis, ...pairs] = await Promise.all([slice().postJson(analysisRequest.path, analysisRequest.body, slice().MESSAGES.textInput), ...requests]);
      if (token !== tx.token) return;
      tx.counts = slice().expectObject(analysis); tx.cases = Object.fromEntries(pairs);
      showError('devlive-text-error', '');
      renderText();
      copyButton.disabled = false;
      setStatus('devlive-text-status', 'Counted on this Mac');
    } catch (error) {
      if (token !== tx.token) return;
      showError('devlive-text-error', error?.message || slice().MESSAGES.textInput);
    }
  }
  function renderText() {
    const cb = byId('devlive-text-count-rows'); cb.replaceChildren();
    for (const [label, value] of countRows(tx.counts)) { const tr = el('tr'); tr.append(el('td', 'key', label), el('td', 'mono', value)); cb.append(tr); }
    const kb = byId('devlive-text-case-rows'); kb.replaceChildren();
    for (const [, label, value] of caseRows(tx.cases)) {
      const flat = value.replace(/\s*\n\s*/g, ' ↵ ');
      const tr = el('tr'); const preview = el('td', 'mono ok-dev-case-val', flat.length > 120 ? `${flat.slice(0, 120)}…` : flat);
      const act = el('td', 'act'); const copyLink = el('button', 'ok-row-action', 'Copy'); copyLink.type = 'button'; copyLink.setAttribute('aria-label', `Copy ${label}`);
      copyLink.onclick = () => copy(value, 'devlive-text-status', `${label} copied.`); act.append(copyLink);
      tr.append(el('td', 'key', label), preview, act); kb.append(tr);
    }
    byId('devlive-text-counts').hidden = false; byId('devlive-text-cases').hidden = false;
  }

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
  const PANELS = { dev_timestamp: ['devlive-dev-timestamp-panel', buildTimestamp], dev_text: ['devlive-dev-text-panel', buildText], dev_uuid: ['devlive-dev-uuid-panel', buildUuid] };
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
  // Hides the three views when another converter mode shows.
  function hideOthers(mode) { for (const [key, [id]] of Object.entries(PANELS)) { const panel = byId(id); if (panel && key !== mode) panel.hidden = true; } }
  doc.addEventListener('keydown', event => {
    if (currentMode !== 'dev_uuid' || !(event.metaKey || event.ctrlKey) || event.key.toLowerCase() !== 'r') return;
    const panel = byId('devlive-dev-uuid-panel');
    if (!panel || panel.hidden || byId('tab-converter')?.classList.contains('hidden')) return;
    event.preventDefault(); generateUuids();
  });

  global.OfficeKitDevViews = Object.freeze({ open, hideOthers, syncStrip, VIEWS, detectTimestamp, loadZones, saveZones, zoneChunks, relativeText, zoneRowText, uuidOptions, caseRows, countRows, MAX_ZONES, ZONES_KEY });
})(window);
