// Spreadsheet & Data Converter › Clean & explore (tools batch 1, TB-7; approved UI
// docs/ui-research/2026-12-08-tools-batch-1.md §3). The file is uploaded once to an in-memory data
// table (POST /api/data-tables); every view, profile, rule check, chart and export sends the ordered
// steps, so removing a step is just a shorter list and the original file never changes.
// Every value reaches the page through textContent or setAttribute; nothing builds HTML strings.

// ---- pure helpers (tested without a DOM) ----
(function dataWorkbenchCore(win) {
  'use strict';

  const LIMITS = Object.freeze({ pageRows: 500, maxSteps: 50, maxFilters: 10, maxRules: 50, chartBars: 12, rowHeight: 28, windowMargin: 100, savedRuleSets: 20, oneOfValues: 200 });
  const PATHS = Object.freeze({ tables: '/api/data-tables' });
  const TABS = Object.freeze(['table', 'profile', 'rules', 'chart']);
  const MODES = Object.freeze(['convert', 'explore']);
  const HIGHLIGHTS = Object.freeze(['none', 'duplicates', 'blanks', 'rule_failures']);
  const TARGETS = Object.freeze(['csv', 'tsv', 'xlsx', 'json', 'yaml', 'html', 'sql']);
  const TEXT_TARGETS = Object.freeze(['csv', 'tsv', 'json', 'yaml', 'html', 'sql']);
  const SAVED_RULES_KEY = 'officekit.dataWorkbench.savedRules.v1';
  const MESSAGES = Object.freeze({
    expired: 'This table is no longer open. Choose the file again.',
    network: 'OfficeKit could not reach its local service. Restart OfficeKit and try again.',
    invalidResponse: 'OfficeKit returned an invalid response.',
    tooManySteps: 'A table can have up to 50 steps. Remove one to add another.',
    tooManyRules: 'Up to 50 rules can be checked at once.',
    filter: 'Write a filter as column, operator and value, for example: city = London and amount > 10.',
    tooManyFilters: 'Use up to 10 conditions in the filter.',
  });
  const RULE_KINDS = Object.freeze({
    required: 'Required', unique: 'Unique', number_range: 'Number range', date_range: 'Date range', length: 'Length',
    one_of: 'One of a list', email: 'Looks like an email', url: 'Looks like a URL', phone: 'Looks like a phone number', pattern: 'Matches a pattern',
  });
  const CASE_LABELS = Object.freeze({ upper: 'UPPER CASE', lower: 'lower case', title: 'Title Case' });
  const FILTER_OPS = Object.freeze([
    ['is not blank', 'not_blank'], ['not blank', 'not_blank'], ['is blank', 'blank'], ['is empty', 'blank'],
    ['contains', 'contains'], ['>=', 'ge'], ['<=', 'le'], ['!=', 'ne'], ['==', 'eq'], ['=', 'eq'], ['>', 'gt'], ['<', 'lt'], ['~', 'contains'],
  ]);
  const VALUE_FREE = new Set(['blank', 'not_blank']);

  function describeStep(step) {
    switch (step.op) {
      case 'trim': return step.columns === 'all' ? 'Trim spaces · all columns' : `Trim spaces · ${step.columns.join(', ')}`;
      case 'case': return `${CASE_LABELS[step.style]} · ${step.column}`;
      case 'fill_blanks': return `Fill blanks · ${step.column} · ${step.with === 'value' ? `“${step.value}”` : `from ${step.with} row`}`;
      case 'replace': return `Replace${step.pattern ? ' pattern' : ''} · ${step.column}`;
      case 'split': return `Split ${step.column} → ${step.into.join(', ')}`;
      case 'merge': return `Merge ${step.columns.join(' + ')} → ${step.into}`;
      case 'change_type': return `${step.column} as ${step.to}`;
      case 'rename': return `Rename ${step.column} → ${step.to}`;
      case 'delete': return `Delete ${step.column}`;
      case 'dedupe': return step.keys ? `Remove duplicates · ${step.keys.join(', ')}` : 'Remove duplicates';
      case 'keep_filtered': return `Keep rows · ${step.filter.length} condition${step.filter.length === 1 ? '' : 's'}`;
      case 'sort': return `Sort ${step.column} ${step.direction === 'asc' ? 'A→Z' : 'Z→A'}`;
      default: return 'Step';
    }
  }

  /** Parses "city = London and amount > 10" against the known column names (longest name first). */
  function parseFilter(text, columns) {
    const source = String(text || '').trim();
    if (!source) return { conditions: [] };
    const names = [...columns].sort((a, b) => b.length - a.length);
    const parts = source.split(/\s+and\s+|\s*;\s*/i).filter(Boolean);
    if (parts.length > LIMITS.maxFilters) return { error: MESSAGES.tooManyFilters };
    const conditions = [];
    for (const part of parts) {
      const lower = part.toLowerCase();
      const column = names.find(name => lower.startsWith(name.toLowerCase()) && /^\s|^[=!<>~]/.test(part.slice(name.length)));
      if (!column) return { error: MESSAGES.filter };
      const rest = part.slice(column.length).trim();
      const match = FILTER_OPS.find(([token]) => rest.toLowerCase().startsWith(token));
      if (!match) return { error: MESSAGES.filter };
      const [token, op] = match;
      const value = rest.slice(token.length).trim().replace(/^"(.*)"$/, '$1');
      if (VALUE_FREE.has(op)) {
        if (value) return { error: MESSAGES.filter };
        conditions.push({ column, op });
      } else {
        if (!value) return { error: MESSAGES.filter };
        conditions.push({ column, op, value });
      }
    }
    return { conditions };
  }

  function viewRequest(state, offset) {
    const body = { steps: state.steps, highlight: state.highlight, offset: Math.max(0, offset | 0), limit: LIMITS.pageRows };
    if (state.filter.length) body.filter = state.filter;
    if (state.sort) body.sort = state.sort;
    if (state.highlight === 'duplicates' && state.duplicateKeys?.length) body.duplicate_keys = state.duplicateKeys;
    if (state.rules.length) body.rules = state.rules;
    if (state.highlight === 'rule_failures' && !state.rules.length) body.highlight = 'none';
    return body;
  }

  function exportRequest(state, target) {
    const body = { steps: state.steps, target_format: target };
    if (state.filter.length) body.filter = state.filter;
    if (state.sort) body.sort = state.sort;
    return body;
  }

  function chartRequest(state) {
    const value = state.chart.agg === 'count' ? { agg: 'count' } : { agg: state.chart.agg, column: state.chart.column };
    const body = { steps: state.steps, kind: state.chart.kind, group_by: state.chart.groupBy, value };
    if (state.filter.length) body.filter = state.filter;
    return body;
  }

  /** The new row offset to fetch so the visible rows stay inside the loaded window, or null. */
  function windowOffset(firstVisible, visibleRows, loadedOffset, loadedCount, totalRows) {
    const first = Math.max(0, firstVisible | 0);
    const last = Math.min(totalRows, first + Math.max(1, visibleRows | 0));
    const loadedEnd = loadedOffset + loadedCount;
    if (first >= loadedOffset && (last <= loadedEnd || loadedEnd >= totalRows)) return null;
    return Math.max(0, Math.min(first - LIMITS.windowMargin, Math.max(0, totalRows - LIMITS.pageRows)));
  }

  /** Calls send(); on 404 table_expired uploads the file again once and repeats the call once. */
  async function withReupload(send, reupload) {
    const first = await send();
    if (!(first && first.status === 404 && first.code === 'table_expired')) return first;
    const uploaded = await reupload();
    if (!uploaded) return first;
    return send();
  }

  /** CSV or TSV text with the page's one formula guard (officekit-results.js): formula-shaped or control-led text stays literal. */
  function toDelimited(rows, delimiter = ',') {
    const guard = win.officekitCsvFormulaGuard;
    if (typeof guard !== 'function') throw new Error('The spreadsheet guard is unavailable. Reload OfficeKit and try again.');
    const quote = cell => {
      const text = String(guard(cell) ?? '');
      return /["\n\r]/.test(text) || text.includes(delimiter) ? `"${text.replaceAll('"', '""')}"` : text;
    };
    return `${rows.map(row => row.map(quote).join(delimiter)).join('\n')}\n`;
  }

  function profileNotes(column, totalRows) {
    const notes = [];
    if (column.mean !== undefined && column.mean !== null) notes.push(`average ${column.mean}`);
    const filled = totalRows - column.blank;
    if (filled > 0 && column.distinct === filled) notes.push('every value is different');
    else if (column.top !== null && column.top !== undefined && column.top_count > 1) notes.push(`most common: ${column.top} (${column.top_count})`);
    if (filled === 0) notes.push('empty');
    return notes.join('; ');
  }

  function profileRows(profile, totalRows) {
    const header = ['Column', 'Type', 'Blank', 'Distinct', 'Min', 'Max', 'Notes'];
    const rows = profile.columns.map(column => [column.name, column.type, String(column.blank), String(column.distinct), column.min ?? '', column.max ?? '', profileNotes(column, totalRows)]);
    return [header, ...rows];
  }

  function describeRule(rule) {
    const label = RULE_KINDS[rule.kind] || rule.kind;
    if (rule.kind === 'number_range' || rule.kind === 'date_range' || rule.kind === 'length') {
      const low = rule.min ?? '…';
      const high = rule.max ?? '…';
      return `${rule.column}: ${label} ${low} to ${high}`;
    }
    if (rule.kind === 'one_of') return `${rule.column}: ${label} (${rule.values.length})`;
    return `${rule.column}: ${label}`;
  }

  function rulesReportRows(rules, result) {
    const header = ['Rule', 'Failing rows'];
    const rows = rules.map((rule, index) => [describeRule(rule), String(result?.rules?.[index]?.failing ?? '')]);
    const footer = result ? [['Rows failing any rule', String(result.total_failing)], ['Failing row numbers', (result.failing_rows || []).join(' ')]] : [];
    return [header, ...rows, ...footer];
  }

  /** Builds a rule from the form fields; returns { rule } or { error }. */
  function buildRule(fields) {
    const rule = { column: fields.column, kind: fields.kind };
    if (!rule.column || !RULE_KINDS[rule.kind]) return { error: 'Choose a column and a rule.' };
    const number = text => (String(text ?? '').trim() === '' ? null : Number(text));
    if (rule.kind === 'number_range' || rule.kind === 'length') {
      const low = number(fields.min);
      const high = number(fields.max);
      if ((low === null && high === null) || [low, high].some(v => v !== null && !Number.isFinite(v))) return { error: 'Enter a minimum, a maximum or both as numbers.' };
      if (rule.kind === 'length' && [low, high].some(v => v !== null && (v < 0 || !Number.isInteger(v)))) return { error: 'Lengths are whole numbers.' };
      if (low !== null && high !== null && low > high) return { error: 'The minimum is larger than the maximum.' };
      if (low !== null) rule.min = low;
      if (high !== null) rule.max = high;
    } else if (rule.kind === 'date_range') {
      const iso = /^\d{4}-\d{2}-\d{2}$/;
      const low = String(fields.min ?? '').trim();
      const high = String(fields.max ?? '').trim();
      if ((!low && !high) || [low, high].some(v => v && !iso.test(v))) return { error: 'Enter dates as YYYY-MM-DD.' };
      if (low && high && low > high) return { error: 'The first date is after the second.' };
      if (low) rule.min = low;
      if (high) rule.max = high;
    } else if (rule.kind === 'one_of') {
      const values = String(fields.values ?? '').split(',').map(v => v.trim()).filter(Boolean);
      if (!values.length || values.length > LIMITS.oneOfValues) return { error: 'List up to 200 allowed values, separated by commas.' };
      rule.values = values;
    } else if (rule.kind === 'pattern') {
      const pattern = String(fields.pattern ?? '');
      if (!pattern) return { error: 'Enter a pattern.' };
      rule.pattern = pattern;
    }
    return { rule };
  }

  /** Client-side preview of a split on a few sample values; mirrors the server's rules. */
  function splitPreview(value, at, text, parts) {
    if (value === null || value === undefined) return Array(parts).fill('');
    let pieces;
    if (at === 'first_space') pieces = value.trim().split(/\s+/).length > 1 ? [value.trim().split(/\s+/)[0], value.trim().replace(/^\S+\s+/, '')] : [value.trim()];
    else if (at === 'every_space') { const words = value.trim().split(/\s+/).filter(Boolean); pieces = [...words.slice(0, parts - 1), words.slice(parts - 1).join(' ')].filter((v, i) => i < words.length); }
    else if (at === 'comma') { const all = value.split(','); pieces = [...all.slice(0, parts - 1), all.slice(parts - 1).join(',')].slice(0, all.length).map(v => v.trim()); }
    else { const all = text ? value.split(text) : [value]; pieces = [...all.slice(0, parts - 1), all.slice(parts - 1).join(text)].slice(0, all.length); }
    return [...pieces, ...Array(Math.max(0, parts - pieces.length)).fill('')].slice(0, parts);
  }

  /** Geometry for an inline SVG chart; only numbers and the given labels are returned. */
  function chartGeometry(series, kind, width = 720, height = 300) {
    const pad = { top: 16, right: 16, bottom: 56, left: 56 };
    const plotW = width - pad.left - pad.right;
    const plotH = height - pad.top - pad.bottom;
    const values = series.map(point => Number(point.value) || 0);
    // The axis ends on round numbers: steps of 1, 2, 2.5 or 5 times a power of ten, and whole ones for whole values.
    const high = Math.max(0, ...values);
    const low = Math.min(0, ...values);
    const rough = (high - low || 1) / 4;
    const power = 10 ** Math.floor(Math.log10(rough));
    let step = [1, 2, 2.5, 5, 10].find(n => n * power >= rough * 0.999) * power;
    if (step < 1 && values.every(Number.isInteger)) step = 1;
    const first = Math.floor(low / step + 1e-9);
    const last = Math.max(first + 1, Math.ceil(high / step - 1e-9));
    const top = last * step;
    const bottom = first * step;
    const span = top - bottom;
    const y = value => pad.top + plotH - ((value - bottom) / span) * plotH;
    const slot = series.length ? plotW / series.length : plotW;
    const items = series.map((point, index) => {
      const value = values[index];
      const cx = pad.left + slot * index + slot / 2;
      const barW = Math.max(2, slot * 0.7);
      return { label: String(point.label), value, cx, x: cx - barW / 2, w: barW, y: Math.min(y(value), y(0)), h: Math.abs(y(value) - y(0)) };
    });
    const ticks = Array.from({ length: last - first + 1 }, (_, i) => Number(((first + i) * step).toPrecision(12))).map(value => ({ value, y: y(value) }));
    const line = kind === 'line' ? items.map(item => `${item.cx.toFixed(1)},${y(item.value).toFixed(1)}`).join(' ') : '';
    return { width, height, pad, baseline: y(0), items, ticks, line };
  }

  function formatNumber(value) {
    if (!Number.isFinite(value)) return '';
    return Math.abs(value) >= 1e6 || (Math.abs(value) < 1e-3 && value !== 0) ? value.toExponential(2) : String(Math.round(value * 1000) / 1000);
  }

  function columnsSignature(columns) {
    return columns.map(column => column.name).join('\u001f');
  }

  function loadSavedRules(storage, columns) {
    try {
      const all = JSON.parse(storage?.getItem(SAVED_RULES_KEY) || '{}');
      const rules = all && typeof all === 'object' ? all[columnsSignature(columns)] : null;
      if (!Array.isArray(rules)) return [];
      const names = new Set(columns.map(column => column.name));
      return rules.filter(rule => rule && typeof rule === 'object' && names.has(rule.column) && RULE_KINDS[rule.kind]).slice(0, LIMITS.maxRules);
    } catch {
      return [];
    }
  }

  function saveRules(storage, columns, rules) {
    try {
      const all = JSON.parse(storage?.getItem(SAVED_RULES_KEY) || '{}');
      const next = all && typeof all === 'object' && !Array.isArray(all) ? all : {};
      const key = columnsSignature(columns);
      delete next[key];
      if (rules.length) next[key] = rules.slice(0, LIMITS.maxRules);
      const keys = Object.keys(next);
      for (const old of keys.slice(0, Math.max(0, keys.length - LIMITS.savedRuleSets))) delete next[old];
      storage.setItem(SAVED_RULES_KEY, JSON.stringify(next));
      return true;
    } catch {
      return false;
    }
  }

  win.OfficeKitDataWorkbenchCore = Object.freeze({
    LIMITS, PATHS, TABS, MODES, HIGHLIGHTS, TARGETS, TEXT_TARGETS, RULE_KINDS, MESSAGES, SAVED_RULES_KEY,
    describeStep, parseFilter, viewRequest, exportRequest, chartRequest, windowOffset, withReupload, toDelimited,
    profileRows, profileNotes, describeRule, rulesReportRows, buildRule, splitPreview, chartGeometry, formatNumber, loadSavedRules, saveRules, columnsSignature,
  });
})(window);

// ---- page logic ----
(function dataWorkbench(win) {
  'use strict';

  const core = win.OfficeKitDataWorkbenchCore;
  const doc = win.document;
  if (!core || !doc || typeof doc.getElementById !== 'function') return;
  const { LIMITS } = core;
  const SVG_NS = 'http://www.w3.org/2000/svg';
  const CHART_EXPORT_COLORS = Object.freeze({ bar: '#2563eb', text: '#475569', axis: '#cbd5e1', background: '#ffffff' });
  const PNG_SCALE = 2;
  const byId = id => doc.getElementById(id);
  const PROPS = new Set(['hidden', 'disabled', 'value', 'checked', 'selected']);

  function el(tag, props = {}, ...children) {
    const node = doc.createElement(tag);
    for (const [key, value] of Object.entries(props)) {
      if (value === undefined || value === null || value === false) continue;
      if (key === 'class') node.className = value;
      else if (key === 'text') node.textContent = value;
      else if (key.startsWith('on')) node.addEventListener(key.slice(2), value);
      else if (PROPS.has(key)) node[key] = value;
      else node.setAttribute(key, value === true ? '' : String(value));
    }
    for (const child of children) if (child !== null && child !== undefined && child !== false) node.append(child);
    return node;
  }
  const svg = (tag, attrs = {}) => {
    const node = doc.createElementNS(SVG_NS, tag);
    for (const [key, value] of Object.entries(attrs)) node.setAttribute(key, String(value));
    return node;
  };
  const link = (label, onclick, attrs = {}) => el('button', { type: 'button', class: 'ok-text-link', text: label, onclick, ...attrs });
  const rowAction = (label, onclick, attrs = {}) => el('button', { type: 'button', class: 'ok-row-action', text: label, onclick, ...attrs });
  const option = (value, label, selected) => el('option', { value, text: label, selected: Boolean(selected) });
  const select = (options, current, attrs = {}) => el('select', { class: 'ok-devlive-select', ...attrs }, ...options.map(([value, label]) => option(value, label, value === current)));

  const state = {
    mode: 'convert',
    tab: 'table',
    source: null,
    table: null,
    steps: [],
    filter: [],
    filterText: '',
    sort: null,
    highlight: 'none',
    duplicateKeys: null,
    rules: [],
    view: null,
    profile: null,
    ruleResult: null,
    chart: { kind: 'bar', groupBy: '', agg: 'count', column: '', format: 'png' },
    chartResult: null,
    form: null,
    menu: null,
    error: '',
    seq: 0,
    uploading: null,
    savedRules: false,
    sheet: '',
  };

  // ---- requests ----

  async function readError(response) {
    try {
      const body = await response.json();
      return { detail: typeof body?.detail === 'string' ? body.detail : '', code: typeof body?.code === 'string' ? body.code : '' };
    } catch {
      return { detail: '', code: '' };
    }
  }

  async function send(path, init, binary = false) {
    let response;
    try {
      response = await win.fetch(win.officekitApiUrl(path), init);
    } catch {
      return { ok: false, status: 0, detail: core.MESSAGES.network, code: 'network' };
    }
    if (!response.ok) return { ok: false, status: response.status, ...(await readError(response)) };
    if (response.status === 204) return { ok: true, status: 204 };
    try {
      return binary ? { ok: true, status: response.status, blob: await response.blob(), name: response.headers?.get?.('content-disposition') || '' } : { ok: true, status: response.status, data: await response.json() };
    } catch {
      return { ok: false, status: response.status, detail: core.MESSAGES.invalidResponse, code: 'invalid_response' };
    }
  }

  async function upload() {
    const source = state.source;
    if (!source) return false;
    if (state.uploading) return state.uploading;
    const run = (async () => {
      const body = new FormData();
      body.append('file', source.blob, source.name);
      const sheet = currentSheet(source);
      if (sheet) body.append('sheet_name', sheet);
      state.sheet = sheet;
      const result = await send(core.PATHS.tables, { method: 'POST', body });
      if (state.source !== source) return false;
      if (!result.ok) {
        showError(result.detail || 'This file could not be opened as a table.');
        return false;
      }
      const table = result.data;
      if (!table || typeof table.id !== 'string' || !Array.isArray(table.columns)) {
        showError(core.MESSAGES.invalidResponse);
        return false;
      }
      state.table = table;
      return true;
    })();
    state.uploading = run;
    try { return await run; } finally { state.uploading = null; }
  }

  function tableCall(suffix, body, binary = false) {
    return core.withReupload(
      () => (state.table ? send(`${core.PATHS.tables}/${state.table.id}${suffix}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }, binary) : Promise.resolve({ ok: false, status: 404, code: 'table_expired' })),
      upload,
    );
  }

  function forgetTable() {
    const old = state.table;
    state.table = null;
    if (old) send(`${core.PATHS.tables}/${old.id}`, { method: 'DELETE' }).catch(() => {});
  }

  // ---- status ----

  function setStatus(message, tone = '') {
    const node = byId('devlive-data-status');
    if (!node) return;
    node.textContent = message;
    if (tone) node.dataset.devliveTone = tone; else delete node.dataset.devliveTone;
  }

  function showError(message) {
    state.error = message;
    const node = byId('dw-error');
    if (node) { node.textContent = message; node.hidden = !message; }
    if (message) setStatus(message, 'bad');
  }

  // ---- mode and source ----

  function isActive() {
    return state.mode === 'explore';
  }

  function panel() {
    return byId('devlive-data-convert-panel');
  }

  function syncModeButtons() {
    for (const button of doc.querySelectorAll?.('[data-data-mode]') || []) button.setAttribute('aria-pressed', String(button.dataset.dataMode === state.mode));
  }

  function setMode(mode) {
    if (!core.MODES.includes(mode) || mode === state.mode) { syncModeButtons(); return; }
    state.mode = mode;
    syncModeButtons();
    const host = panel();
    host?.classList.toggle('is-exploring', mode === 'explore');
    if (mode === 'explore') {
      const to = byId('devlive-data-to');
      if (to) for (const item of to.options) item.disabled = false;
      sourceChanged(win.OfficeKitDevLive?.dataSource?.() || null);
    } else {
      host?.classList.remove('has-table');
      const mount = byId('devlive-data-workbench');
      if (mount) mount.hidden = true;
      closeMenu();
      resetBar();
      win.OfficeKitDevLive?.runData?.();
    }
  }

  function currentSheet(source) {
    const sheet = byId('devlive-data-sheet');
    return source?.ext === 'xlsx' && sheet && !sheet.hidden ? sheet.value || '' : '';
  }

  /** The same file (or the same pasted text) on the same worksheet: keep the table and its steps. */
  async function sameSource(a, b) {
    if (!a || !b) return a === b;
    if (a.name !== b.name || a.ext !== b.ext || a.blob?.size !== b.blob?.size || currentSheet(a) !== state.sheet) return false;
    if (a.blob === b.blob) return true;
    if (a.blob?.lastModified !== undefined) return a.blob.lastModified === b.blob?.lastModified;
    try { return (await a.blob.text()) === (await b.blob.text()); } catch { return false; }
  }

  async function sourceChanged(source) {
    if (state.table && await sameSource(source, state.source)) { render(); refresh(); return; }
    forgetTable();
    state.source = source;
    state.steps = [];
    state.filter = [];
    state.filterText = '';
    state.sort = null;
    state.duplicateKeys = null;
    state.view = state.profile = state.ruleResult = state.chartResult = null;
    state.form = null;
    showError('');
    const host = panel();
    const mount = byId('devlive-data-workbench');
    if (!source) {
      host?.classList.remove('has-table');
      if (mount) mount.hidden = true;
      resetBar(true);
      setStatus('Choose or drop a file to clean and explore it.');
      return;
    }
    setStatus('Opening the table…');
    const ok = await upload();
    if (!ok || state.source !== source) return;
    state.rules = core.loadSavedRules(storage(), state.table.columns);
    state.savedRules = state.rules.length > 0;
    const firstColumn = state.table.columns[0]?.name || '';
    const numeric = state.table.columns.find(column => column.type === 'number');
    state.chart = { ...state.chart, groupBy: firstColumn, column: numeric?.name || '', agg: state.chart.agg !== 'count' && !numeric ? 'count' : state.chart.agg };
    host?.classList.add('has-table');
    if (mount) mount.hidden = false;
    setStatus(state.savedRules ? 'Opened. Your saved rules for these columns are applied.' : 'Opened. The original file is never changed.', 'ok');
    render();
    refresh();
  }

  function storage() {
    try { return win.localStorage || null; } catch { return null; }
  }

  // ---- data loading ----

  async function refresh() {
    if (!state.table || !isActive()) return;
    if (state.tab === 'table') return loadView(state.view?.offset || 0);
    if (state.tab === 'profile') return loadProfile();
    if (state.tab === 'rules') return loadRules();
    return loadChart();
  }

  /** Post one tab's request and keep only the latest answer; a failure shows the fixed message. */
  async function loadTab(path, body, { apply, render = renderTabBody, clearOnError = false }) {
    const seq = ++state.seq;
    const result = await tableCall(path, body);
    if (seq !== state.seq) return;
    if (!result.ok) {
      // The chart drops its old picture on a failure, so a stale chart never sits beside the error.
      if (clearOnError) { apply(null); render(); }
      showError(result.detail || core.MESSAGES.invalidResponse);
      if (clearOnError) updateBar();
      return;
    }
    showError('');
    apply(result.data);
    render();
    updateBar();
  }

  /** A tab with nothing to ask (no rules, no chart columns) shows its empty state without a request. */
  function clearTab(apply) {
    apply(null);
    renderTabBody();
    updateBar();
  }

  function loadView(offset = 0) {
    return loadTab('/views', core.viewRequest(state, offset), {
      apply: data => { state.view = data; },
      render: () => { renderSteps(); renderChips(); renderTable(); },
    });
  }

  function loadProfile() {
    return loadTab('/profiles', { steps: state.steps }, { apply: data => { state.profile = data; } });
  }

  function loadRules() {
    const apply = data => { state.ruleResult = data; };
    if (!state.rules.length) return clearTab(apply);
    return loadTab('/rule-checks', { steps: state.steps, rules: state.rules }, { apply });
  }

  function loadChart() {
    const apply = data => { state.chartResult = data; };
    if (!state.chart.groupBy || (state.chart.agg !== 'count' && !state.chart.column)) return clearTab(apply);
    return loadTab('/charts', core.chartRequest(state), { apply, clearOnError: true });
  }

  // ---- steps ----

  function currentColumns() {
    return state.view?.columns || state.table?.columns || [];
  }

  function addStep(step) {
    if (state.steps.length >= LIMITS.maxSteps) { showError(core.MESSAGES.tooManySteps); return; }
    state.steps = [...state.steps, step];
    state.form = null;
    closeMenu();
    state.view = null;
    renderForm();
    refresh();
  }

  function removeStep(index) {
    state.steps = state.steps.filter((_, i) => i !== index);
    state.view = null;
    refresh();
  }

  // ---- rendering ----

  function render() {
    const root = byId('dw-root');
    if (!root) return;
    const name = byId('dw-file-name');
    if (name) name.textContent = state.table?.name || '';
    const meta = byId('dw-file-meta');
    if (meta) meta.textContent = state.table ? `${state.table.row_count.toLocaleString()} rows · ${state.table.columns.length} columns` : '';
    const tabs = el('div', { class: 'ok-segmented ok-devlive-seg ok-dw-tabs', role: 'tablist', 'aria-label': 'Clean and explore views' },
      ...core.TABS.map(tab => el('button', { type: 'button', role: 'tab', class: 'ok-segment', id: `dw-tab-${tab}`, 'aria-selected': String(state.tab === tab), tabindex: state.tab === tab ? '0' : '-1', text: tab[0].toUpperCase() + tab.slice(1), onclick: () => selectTab(tab) })));
    root.replaceChildren(
      tabs,
      el('div', { id: 'dw-steps', class: 'ok-dw-steps', 'aria-label': 'Steps' }),
      el('div', { id: 'dw-form', class: 'ok-dw-form', hidden: true }),
      el('p', { id: 'dw-error', class: 'ok-dw-hint is-bad', role: 'alert', 'data-officekit-no-bug-report': 'true', hidden: !state.error, text: state.error }),
      el('div', { id: 'dw-body', role: 'tabpanel', 'aria-labelledby': `dw-tab-${state.tab}` }),
    );
    renderSteps();
    renderForm();
    renderTabBody();
    updateBar();
  }

  function selectTab(tab) {
    if (!core.TABS.includes(tab)) return;
    state.tab = tab;
    closeMenu();
    for (const name of core.TABS) {
      const button = byId(`dw-tab-${name}`);
      if (!button) continue;
      button.setAttribute('aria-selected', String(name === tab));
      button.setAttribute('tabindex', name === tab ? '0' : '-1');
    }
    byId('dw-body')?.setAttribute('aria-labelledby', `dw-tab-${tab}`);
    renderTabBody();
    updateBar();
    refresh();
  }

  function renderSteps() {
    const node = byId('dw-steps');
    if (!node) return;
    const counts = state.view?.step_counts || [];
    const failures = state.view?.step_failures || [];
    const items = state.steps.map((step, index) => el('span', { class: 'ok-dw-step' },
      el('span', { text: `${index + 1}. ${core.describeStep(step)}` }),
      counts[index] !== undefined ? el('small', { text: `· ${counts[index].toLocaleString()} rows` }) : null,
      failures[index] ? el('small', { class: 'is-bad', text: `· ${failures[index].toLocaleString()} not converted` }) : null,
      rowAction('×', () => removeStep(index), { 'aria-label': `Remove step ${index + 1}` })));
    node.replaceChildren(el('b', { text: 'Steps' }), ...(items.length ? items : [el('span', { text: 'None yet. Use a column’s ▾ menu.' })]));
  }

  function renderTabBody() {
    const body = byId('dw-body');
    if (!body) return;
    if (state.tab === 'table') body.replaceChildren(tableToolbar(), duplicatesLine(), filterHint(), tableScroller());
    else if (state.tab === 'profile') body.replaceChildren(profileBody());
    else if (state.tab === 'rules') body.replaceChildren(...rulesBody());
    else body.replaceChildren(...chartBody());
    if (state.tab === 'table') { renderChips(); renderTable(); }
  }

  // Table tab

  function tableToolbar() {
    const input = el('input', { id: 'dw-filter', type: 'text', class: 'ok-dw-filter', value: state.filterText, placeholder: 'Filter: city = London and amount > 10', 'aria-label': 'Filter rows', 'aria-describedby': 'dw-filter-hint', autocomplete: 'off', spellcheck: 'false' });
    let timer = null;
    const apply = () => {
      state.filterText = input.value;
      const parsed = core.parseFilter(input.value, currentColumns().map(column => column.name));
      const hint = byId('dw-filter-hint');
      if (parsed.error) {
        input.setAttribute('aria-invalid', 'true');
        if (hint) { hint.textContent = parsed.error; hint.hidden = false; }
        return;
      }
      input.removeAttribute('aria-invalid');
      if (hint) hint.hidden = true;
      state.filter = parsed.conditions;
      loadView(0);
    };
    input.addEventListener('input', () => { win.clearTimeout(timer); timer = win.setTimeout(apply, 300); });
    input.addEventListener('keydown', event => { if (event.key === 'Enter') { win.clearTimeout(timer); apply(); } });
    return el('div', { class: 'ok-dw-toolbar' }, input, el('div', { id: 'dw-chips', class: 'ok-segmented ok-dw-chips', role: 'group', 'aria-label': 'Show only' }));
  }

  function filterHint() {
    return el('p', { id: 'dw-filter-hint', class: 'ok-dw-hint is-bad', role: 'alert', 'data-officekit-no-bug-report': 'true', hidden: true });
  }

  function renderChips() {
    const node = byId('dw-chips');
    if (!node) return;
    const marks = state.view?.marks || {};
    const chip = (key, label, count) => el('button', { type: 'button', class: 'ok-segment', 'aria-pressed': String(state.highlight === key), text: count === undefined || count === null ? label : `${label} ${count.toLocaleString()}`, onclick: () => setHighlight(state.highlight === key ? 'none' : key) });
    const chips = [chip('duplicates', 'Duplicates', marks.duplicates), chip('blanks', 'Blanks', marks.blanks)];
    if (state.rules.length) chips.push(chip('rule_failures', 'Rule failures', marks.rule_failures));
    node.replaceChildren(...chips);
    const line = byId('dw-duplicates');
    if (line) line.replaceWith(duplicatesLine());
  }

  function setHighlight(key) {
    if (!core.HIGHLIGHTS.includes(key)) return;
    state.highlight = key;
    state.view = null;
    if (state.tab !== 'table') selectTab('table'); else loadView(0);
  }

  function duplicatesLine() {
    const node = el('div', { id: 'dw-duplicates', class: 'ok-dw-line', hidden: state.highlight !== 'duplicates' });
    if (state.highlight !== 'duplicates') return node;
    const chosen = Array.isArray(state.duplicateKeys);
    const mode = select([['all', 'Every column matches'], ['some', 'Chosen columns match']], chosen ? 'some' : 'all', { 'aria-label': 'Which columns must match' });
    mode.addEventListener('change', () => { state.duplicateKeys = mode.value === 'some' ? [] : null; renderChips(); if (mode.value === 'all') loadView(0); });
    node.append(mode);
    if (chosen) {
      for (const column of currentColumns()) {
        const box = el('input', { type: 'checkbox', checked: state.duplicateKeys.includes(column.name) });
        box.addEventListener('change', () => {
          state.duplicateKeys = box.checked ? [...state.duplicateKeys, column.name] : state.duplicateKeys.filter(name => name !== column.name);
          loadView(0);
        });
        node.append(el('label', {}, box, el('span', { text: column.name })));
      }
    }
    const count = state.view?.marks?.duplicates || 0;
    node.append(el('span', { text: 'The first row of each group is kept.' }));
    if (count > 0 && (!chosen || state.duplicateKeys.length)) {
      node.append(link(`Remove ${count.toLocaleString()} duplicate row${count === 1 ? '' : 's'}`, () => {
        const step = chosen ? { op: 'dedupe', keys: [...state.duplicateKeys] } : { op: 'dedupe' };
        state.highlight = 'none';
        addStep(step);
      }));
    }
    return node;
  }

  function tableScroller() {
    const scroller = el('div', { id: 'dw-scroll', class: 'ok-dw-scroll', tabindex: '0', 'aria-label': 'Table rows' });
    let pending = false;
    scroller.addEventListener('scroll', () => {
      if (pending) return;
      pending = true;
      (win.requestAnimationFrame || (fn => win.setTimeout(fn, 16)))(() => { pending = false; onScroll(scroller); });
    });
    scroller.append(el('table', { id: 'dw-table', class: 'ok-data-table ok-dw-table' }), el('div', { id: 'dw-menu', class: 'ok-dw-menu', role: 'menu', hidden: true }));
    return scroller;
  }

  function onScroll(scroller) {
    const view = state.view;
    if (!view) return;
    const first = Math.floor(scroller.scrollTop / LIMITS.rowHeight);
    const visible = Math.ceil((scroller.clientHeight || 420) / LIMITS.rowHeight);
    const offset = core.windowOffset(first, visible, view.offset, view.rows.length, view.matching_rows);
    if (offset !== null) loadView(offset);
  }

  function renderTable() {
    const table = byId('dw-table');
    const view = state.view;
    if (!table) return;
    if (!view) { table.replaceChildren(); return; }
    const head = el('tr', {}, el('th', { class: 'ok-dw-rownum', scope: 'col', text: '#' }));
    view.columns.forEach(column => {
      const sorted = state.sort?.column === column.name ? state.sort.direction : null;
      head.append(el('th', { scope: 'col', 'aria-sort': sorted === 'asc' ? 'ascending' : sorted === 'desc' ? 'descending' : 'none' },
        link(`${column.name}${sorted === 'asc' ? ' ↑' : sorted === 'desc' ? ' ↓' : ''}`, () => toggleSort(column.name), { title: 'Sort this view' }),
        rowAction('▾', event => openMenu(column.name, event?.currentTarget), { 'aria-haspopup': 'menu', 'aria-label': `Column options for ${column.name}` }),
        el('small', { text: `${column.type} · ${column.blank.toLocaleString()} blank · ${column.distinct.toLocaleString()} distinct` })));
    });
    const body = el('tbody');
    const spacer = rows => {
      const cell = el('td', { colspan: String(view.columns.length + 1) });
      cell.style.height = `${rows * LIMITS.rowHeight}px`;
      return el('tr', { class: 'ok-dw-spacer', 'aria-hidden': 'true' }, cell);
    };
    if (view.offset > 0) body.append(spacer(view.offset));
    view.rows.forEach((cells, index) => {
      const row = el('tr', {}, el('td', { class: 'ok-dw-rownum', text: String(view.row_numbers[index]) }));
      for (const cell of cells) row.append(el('td', { class: cell === null || String(cell).trim() === '' ? 'is-blank' : undefined, text: cell ?? '' }));
      body.append(row);
    });
    const after = view.matching_rows - view.offset - view.rows.length;
    if (after > 0) body.append(spacer(after));
    table.replaceChildren(el('thead', {}, head), body);
    if (!view.rows.length) table.append(el('caption', { text: view.total_rows ? 'No rows match.' : 'This table has no rows.' }));
    const meta = byId('dw-file-meta');
    if (meta) meta.textContent = `${view.total_rows.toLocaleString()} rows${view.matching_rows !== view.total_rows ? ` · ${view.matching_rows.toLocaleString()} shown` : ''} · ${view.columns.length} columns`;
  }

  function toggleSort(column) {
    const current = state.sort?.column === column ? state.sort.direction : null;
    state.sort = current === 'asc' ? { column, direction: 'desc' } : current === 'desc' ? null : { column, direction: 'asc' };
    loadView(0);
  }

  // Column menu and inline forms

  function closeMenu() {
    state.menu = null;
    const menu = byId('dw-menu');
    if (menu) { menu.hidden = true; menu.replaceChildren(); }
  }

  function openMenu(column, anchor) {
    const menu = byId('dw-menu');
    if (!menu) return;
    if (state.menu === column) { closeMenu(); return; }
    state.menu = column;
    const item = (label, action) => rowAction(label, () => { closeMenu(); action(); }, { role: 'menuitem' });
    menu.replaceChildren(
      item('Sort A→Z', () => addStep({ op: 'sort', column, direction: 'asc' })),
      item('Sort Z→A', () => addStep({ op: 'sort', column, direction: 'desc' })),
      item('Split…', () => openForm('split', column)),
      item('Merge with…', () => openForm('merge', column)),
      item('Trim spaces', () => addStep({ op: 'trim', columns: [column] })),
      item('Change case…', () => openForm('case', column)),
      item('Fill blanks…', () => openForm('fill_blanks', column)),
      item('Find & replace…', () => openForm('replace', column)),
      item('Change type…', () => openForm('change_type', column)),
      item('Rename…', () => openForm('rename', column)),
      item('Delete column', () => addStep({ op: 'delete', column })),
    );
    const scroller = byId('dw-scroll');
    if (anchor && scroller && typeof anchor.getBoundingClientRect === 'function') {
      const box = anchor.getBoundingClientRect();
      const host = scroller.getBoundingClientRect();
      menu.style.top = `${box.bottom - host.top + scroller.scrollTop + 4}px`;
      menu.style.left = `${Math.max(0, box.left - host.left + scroller.scrollLeft - 150)}px`;
    }
    menu.hidden = false;
  }

  function openForm(kind, column) {
    state.form = { kind, column };
    renderForm();
  }

  function sampleValues(column) {
    const index = state.view?.columns.findIndex(item => item.name === column) ?? -1;
    if (index < 0) return [];
    return state.view.rows.map(row => row[index]).filter(value => value !== null && String(value).trim() !== '').slice(0, 3);
  }

  function renderForm() {
    const node = byId('dw-form');
    if (!node) return;
    const form = state.form;
    if (!form) { node.hidden = true; node.replaceChildren(); return; }
    const { column } = form;
    const hint = el('p', { class: 'ok-dw-hint is-bad', role: 'alert', 'data-officekit-no-bug-report': 'true', hidden: true });
    const fail = message => { hint.textContent = message; hint.hidden = false; };
    const input = (label, value = '', attrs = {}) => { const field = el('input', { type: 'text', value, 'aria-label': label, autocomplete: 'off', spellcheck: 'false', ...attrs }); return [field, el('label', {}, el('span', { text: label }), field)]; };
    const actions = submit => el('div', { class: 'ok-dw-line' }, link('Add step', submit), link('Cancel', () => { state.form = null; renderForm(); }));
    const names = currentColumns().map(item => item.name);
    let fields;
    if (form.kind === 'split') {
      const at = select([['first_space', 'At the first space'], ['every_space', 'At every space'], ['comma', 'At commas'], ['text', 'At this text…']], 'first_space', { 'aria-label': 'Split at' });
      const [text, textLabel] = input('Text', '', { maxlength: '64' });
      const [into, intoLabel] = input('New columns (comma-separated)', `${column}_1, ${column}_2`);
      const preview = el('p', { class: 'ok-dw-hint' });
      const update = () => {
        textLabel.hidden = at.value !== 'text';
        const parts = into.value.split(',').map(v => v.trim()).filter(Boolean).length || 2;
        preview.textContent = sampleValues(column).map(value => core.splitPreview(value, at.value, text.value, parts).map(v => `“${v}”`).join(' | ')).join('   ·   ') || 'No sample values on this page.';
      };
      for (const field of [at, text, into]) field.addEventListener(field === at ? 'change' : 'input', update);
      update();
      fields = [el('div', { class: 'ok-dw-line' }, at, textLabel, intoLabel), preview, hint, actions(() => {
        const parts = into.value.split(',').map(v => v.trim()).filter(Boolean);
        if (parts.length < 2 || parts.length > 10) return fail('Name 2 to 10 new columns.');
        if (at.value === 'first_space' && parts.length !== 2) return fail('Splitting at the first space makes 2 columns.');
        if (at.value === 'text' && !text.value) return fail('Enter the text to split at.');
        addStep({ op: 'split', column, at: at.value, ...(at.value === 'text' ? { text: text.value } : {}), into: parts });
      })];
    } else if (form.kind === 'merge') {
      const boxes = names.filter(name => name !== column).map(name => [name, el('input', { type: 'checkbox' })]);
      const [separator, separatorLabel] = input('Separator', ' ', { maxlength: '8' });
      const [into, intoLabel] = input('New column', column);
      fields = [el('div', { class: 'ok-dw-line' }, ...boxes.map(([name, box]) => el('label', {}, box, el('span', { text: name })))), el('div', { class: 'ok-dw-line' }, separatorLabel, intoLabel), hint, actions(() => {
        const chosen = boxes.filter(([, box]) => box.checked).map(([name]) => name);
        if (chosen.length < 1 || chosen.length > 4) return fail('Choose 1 to 4 columns to merge with this one.');
        if (!into.value.trim()) return fail('Name the merged column.');
        addStep({ op: 'merge', columns: [column, ...chosen], separator: separator.value, into: into.value.trim() });
      })];
    } else if (form.kind === 'case') {
      const style = select([['upper', 'UPPER CASE'], ['lower', 'lower case'], ['title', 'Title Case']], 'upper', { 'aria-label': 'Case' });
      fields = [el('div', { class: 'ok-dw-line' }, style), actions(() => addStep({ op: 'case', column, style: style.value }))];
    } else if (form.kind === 'fill_blanks') {
      const mode = select([['value', 'With a value'], ['previous', 'From the row above'], ['next', 'From the row below']], 'value', { 'aria-label': 'Fill with' });
      const [value, valueLabel] = input('Value', '', { maxlength: '4096' });
      mode.addEventListener('change', () => { valueLabel.hidden = mode.value !== 'value'; });
      fields = [el('div', { class: 'ok-dw-line' }, mode, valueLabel), hint, actions(() => addStep(mode.value === 'value' ? { op: 'fill_blanks', column, with: 'value', value: value.value } : { op: 'fill_blanks', column, with: mode.value }))];
    } else if (form.kind === 'replace') {
      const [find, findLabel] = input('Find', '', { maxlength: '4096' });
      const [replace, replaceLabel] = input('Replace with ($1 for groups)', '', { maxlength: '4096' });
      const pattern = el('input', { type: 'checkbox' });
      fields = [el('div', { class: 'ok-dw-line' }, findLabel, replaceLabel, el('label', {}, pattern, el('span', { text: 'Pattern' }))), hint, actions(() => {
        if (!find.value) return fail('Enter the text to find.');
        addStep({ op: 'replace', column, find: find.value, replace: replace.value, pattern: pattern.checked });
      })];
    } else if (form.kind === 'change_type') {
      const to = select([['number', 'Number'], ['date', 'Date (YYYY-MM-DD)'], ['text', 'Text']], 'number', { 'aria-label': 'Type' });
      const order = select([['auto', 'Dates read as day/month'], ['mdy', 'Dates read as month/day'], ['ymd', 'Only year-month-day dates']], 'auto', { 'aria-label': 'Date order' });
      to.addEventListener('change', () => { order.hidden = to.value !== 'date'; });
      order.hidden = true;
      fields = [el('div', { class: 'ok-dw-line' }, to, order), el('p', { class: 'ok-dw-hint', text: 'Cells that cannot be read keep their text and are counted.' }), actions(() => addStep(to.value === 'date' ? { op: 'change_type', column, to: 'date', date_format: order.value } : { op: 'change_type', column, to: to.value }))];
    } else {
      const [to, toLabel] = input('New name', column, { maxlength: '256' });
      fields = [el('div', { class: 'ok-dw-line' }, toLabel), hint, actions(() => {
        const name = to.value.trim();
        if (!name) return fail('Enter a name.');
        if (name !== column && names.includes(name)) return fail('Another column already has that name.');
        addStep({ op: 'rename', column, to: name });
      })];
    }
    const titles = { split: 'Split', merge: 'Merge', case: 'Change case of', fill_blanks: 'Fill blanks in', replace: 'Find & replace in', change_type: 'Change type of', rename: 'Rename' };
    node.replaceChildren(el('h3', { text: `${titles[form.kind]} “${column}”` }), ...fields);
    node.hidden = false;
  }

  // Profile tab

  function profileBody() {
    if (!state.profile) return el('p', { class: 'ok-dw-hint', text: 'Reading the columns…' });
    const rows = core.profileRows(state.profile, state.view?.total_rows ?? state.table?.row_count ?? 0);
    const [header, ...body] = rows;
    return el('table', { class: 'ok-dw-grid' },
      el('thead', {}, el('tr', {}, ...header.map(label => el('th', { scope: 'col', text: label })))),
      el('tbody', {}, ...body.map(row => el('tr', {}, ...row.map(cell => el('td', { text: cell }))))));
  }

  // Rules tab

  function rulesBody() {
    const list = el('table', { class: 'ok-dw-grid' }, el('thead', {}, el('tr', {}, el('th', { scope: 'col', text: 'Rule' }), el('th', { scope: 'col', text: 'Failing rows' }), el('th', { scope: 'col', text: '' }))));
    const body = el('tbody');
    state.rules.forEach((rule, index) => {
      const failing = state.ruleResult?.rules?.[index]?.failing;
      body.append(el('tr', {}, el('td', { text: core.describeRule(rule) }), el('td', { class: failing ? 'is-bad' : undefined, text: failing === undefined ? '…' : failing.toLocaleString() }),
        el('td', {}, rowAction('×', () => { state.rules = state.rules.filter((_, i) => i !== index); state.ruleResult = null; loadRules(); }, { 'aria-label': `Remove rule ${index + 1}` }))));
    });
    list.append(body);
    const parts = [];
    if (state.rules.length) parts.push(list); else parts.push(el('p', { class: 'ok-dw-hint', text: 'No rules yet. Add a rule to check every row.' }));
    if (state.ruleResult) parts.push(el('p', { class: 'ok-dw-hint', text: `${state.ruleResult.total_failing.toLocaleString()} row${state.ruleResult.total_failing === 1 ? '' : 's'} fail at least one rule.` }));
    const links = el('div', { class: 'ok-dw-line' }, link('Add rule…', () => { const form = byId('dw-rule-form'); if (form) form.hidden = !form.hidden; }));
    if (state.ruleResult?.total_failing) links.append(link('Show failing rows', () => setHighlight('rule_failures')));
    if (state.rules.length || state.savedRules) links.append(link(state.savedRules ? 'Forget saved rules' : 'Save rules for next time', toggleSavedRules, { title: 'Kept on this Mac' }));
    parts.push(links, ruleForm());
    return parts;
  }

  function toggleSavedRules() {
    if (!state.table) return;
    const store = storage();
    const ok = core.saveRules(store, state.table.columns, state.savedRules ? [] : state.rules);
    if (!ok) { setStatus('Rules could not be saved on this Mac.', 'bad'); return; }
    state.savedRules = !state.savedRules;
    setStatus(state.savedRules ? 'Rules saved on this Mac for files with these columns.' : 'Saved rules removed.', 'ok');
    renderTabBody();
  }

  function ruleForm() {
    const names = currentColumns().map(item => item.name);
    const column = select(names.map(name => [name, name]), names[0], { 'aria-label': 'Column' });
    const kind = select(Object.entries(core.RULE_KINDS), 'required', { 'aria-label': 'Rule' });
    const field = (label, attrs = {}) => { const node = el('input', { type: 'text', 'aria-label': label, placeholder: label, autocomplete: 'off', spellcheck: 'false', ...attrs }); return node; };
    const min = field('Minimum');
    const max = field('Maximum');
    const values = field('Allowed values, comma-separated', { maxlength: '20000' });
    const pattern = field('Pattern', { maxlength: '4096' });
    const hint = el('p', { class: 'ok-dw-hint is-bad', role: 'alert', 'data-officekit-no-bug-report': 'true', hidden: true });
    const sync = () => {
      const k = kind.value;
      min.hidden = max.hidden = !['number_range', 'date_range', 'length'].includes(k);
      min.placeholder = k === 'date_range' ? 'From YYYY-MM-DD' : 'Minimum';
      max.placeholder = k === 'date_range' ? 'To YYYY-MM-DD' : 'Maximum';
      values.hidden = k !== 'one_of';
      pattern.hidden = k !== 'pattern';
    };
    kind.addEventListener('change', sync);
    sync();
    const form = el('div', { id: 'dw-rule-form', class: 'ok-dw-form', hidden: true },
      el('div', { class: 'ok-dw-line' }, column, kind, min, max, values, pattern), hint,
      el('div', { class: 'ok-dw-line' }, link('Add rule', () => {
        if (state.rules.length >= LIMITS.maxRules) { hint.textContent = core.MESSAGES.tooManyRules; hint.hidden = false; return; }
        const built = core.buildRule({ column: column.value, kind: kind.value, min: min.value, max: max.value, values: values.value, pattern: pattern.value });
        if (built.error) { hint.textContent = built.error; hint.hidden = false; return; }
        state.rules = [...state.rules, built.rule];
        if (state.savedRules) core.saveRules(storage(), state.table.columns, state.rules);
        loadRules();
      }), link('Cancel', () => { form.hidden = true; })));
    return form;
  }

  // Chart tab

  function chartBody() {
    const names = currentColumns().map(item => item.name);
    const kind = el('div', { class: 'ok-segmented ok-devlive-seg', role: 'group', 'aria-label': 'Chart type' },
      ...[['bar', 'Bar'], ['line', 'Line']].map(([value, label]) => el('button', { type: 'button', class: 'ok-segment', 'aria-pressed': String(state.chart.kind === value), text: label, onclick: () => { state.chart.kind = value; loadChart(); } })));
    const group = select(names.map(name => [name, name]), state.chart.groupBy, { 'aria-label': 'Group by' });
    group.addEventListener('change', () => { state.chart.groupBy = group.value; loadChart(); });
    const agg = select([['count', 'Count of rows'], ['sum', 'Sum of'], ['mean', 'Average of']], state.chart.agg, { 'aria-label': 'Value' });
    const column = select(names.map(name => [name, name]), state.chart.column || names[0], { 'aria-label': 'Value column', hidden: state.chart.agg === 'count' });
    agg.addEventListener('change', () => { state.chart.agg = agg.value; if (agg.value !== 'count' && !state.chart.column) state.chart.column = column.value; loadChart(); });
    column.addEventListener('change', () => { state.chart.column = column.value; loadChart(); });
    const format = select([['png', 'Save as PNG'], ['svg', 'Save as SVG']], state.chart.format, { 'aria-label': 'Chart file type' });
    format.addEventListener('change', () => { state.chart.format = format.value; updateBar(); });
    const controls = el('div', { class: 'ok-dw-line' }, kind, el('label', {}, el('span', { text: 'Group by' }), group), el('label', {}, el('span', { text: 'Value' }), agg, column), format);
    const result = state.chartResult;
    if (!result) return [controls, el('p', { class: 'ok-dw-hint', text: 'Choose what to group by and the value to show.' })];
    if (!result.series.length) return [controls, el('p', { class: 'ok-dw-hint', text: 'No rows to chart.' })];
    const notes = el('p', { class: 'ok-dw-hint', text: result.other ? `Showing the ${result.series.length} largest groups; ${result.other.groups.toLocaleString()} more are grouped as Other (${core.formatNumber(result.other.value)}). Uses the rows after steps and filter.` : 'Uses the rows after steps and filter.' });
    return [controls, drawChart(result), notes];
  }

  function drawChart(result) {
    const geometry = core.chartGeometry(result.series, state.chart.kind);
    const root = svg('svg', { id: 'dw-chart', class: 'ok-dw-chart', viewBox: `0 0 ${geometry.width} ${geometry.height}`, role: 'img', 'aria-label': `${state.chart.kind === 'bar' ? 'Bar' : 'Line'} chart of ${result.series.length} groups`, xmlns: 'http://www.w3.org/2000/svg' });
    const text = (x, y, value, anchor = 'middle', extra = {}) => { const node = svg('text', { x: x.toFixed(1), y: y.toFixed(1), 'text-anchor': anchor, fill: CHART_EXPORT_COLORS.text, 'font-size': '12', 'font-family': 'sans-serif', ...extra }); node.textContent = value; return node; };
    for (const tick of geometry.ticks) {
      root.append(svg('line', { class: 'ok-dw-axis', x1: geometry.pad.left, x2: geometry.width - geometry.pad.right, y1: tick.y.toFixed(1), y2: tick.y.toFixed(1), stroke: CHART_EXPORT_COLORS.axis }));
      root.append(text(geometry.pad.left - 6, tick.y + 4, core.formatNumber(tick.value), 'end'));
    }
    if (state.chart.kind === 'bar') {
      for (const item of geometry.items) {
        const bar = svg('rect', { class: 'ok-dw-bar', x: item.x.toFixed(1), y: item.y.toFixed(1), width: item.w.toFixed(1), height: Math.max(0.5, item.h).toFixed(1), fill: CHART_EXPORT_COLORS.bar });
        const title = svg('title');
        title.textContent = `${item.label}: ${core.formatNumber(item.value)}`;
        bar.append(title);
        root.append(bar);
      }
    } else {
      root.append(svg('polyline', { class: 'ok-dw-line-path', points: geometry.line, fill: 'none', stroke: CHART_EXPORT_COLORS.bar, 'stroke-width': '2' }));
      for (const item of geometry.items) {
        const dot = svg('circle', { class: 'ok-dw-dot', cx: item.cx.toFixed(1), cy: (item.value >= 0 ? item.y : item.y + item.h).toFixed(1), r: '3', fill: CHART_EXPORT_COLORS.bar });
        const title = svg('title');
        title.textContent = `${item.label}: ${core.formatNumber(item.value)}`;
        dot.append(title);
        root.append(dot);
      }
    }
    for (const item of geometry.items) {
      const label = item.label.length > 14 ? `${item.label.slice(0, 13)}…` : item.label;
      root.append(text(item.cx, geometry.height - geometry.pad.bottom + 16, label, 'end', { transform: `rotate(-30 ${item.cx.toFixed(1)} ${(geometry.height - geometry.pad.bottom + 16).toFixed(1)})` }));
    }
    return root;
  }

  function chartSvgText() {
    const node = byId('dw-chart');
    if (!node || typeof win.XMLSerializer !== 'function') return '';
    const clone = node.cloneNode(true);
    clone.removeAttribute('class');
    const width = clone.getAttribute('viewBox')?.split(' ')[2] || '720';
    const height = clone.getAttribute('viewBox')?.split(' ')[3] || '300';
    clone.setAttribute('width', width);
    clone.setAttribute('height', height);
    const background = svg('rect', { width, height, fill: CHART_EXPORT_COLORS.background });
    clone.insertBefore(background, clone.firstChild);
    return new win.XMLSerializer().serializeToString(clone);
  }

  function chartPng() {
    const markup = chartSvgText();
    if (!markup) return Promise.reject(new Error('The chart could not be drawn.'));
    return new Promise((resolve, reject) => {
      const url = win.URL.createObjectURL(new Blob([markup], { type: 'image/svg+xml' }));
      const image = new win.Image();
      image.onload = () => {
        const canvas = doc.createElement('canvas');
        canvas.width = image.width * PNG_SCALE;
        canvas.height = image.height * PNG_SCALE;
        const context = canvas.getContext('2d');
        context.scale(PNG_SCALE, PNG_SCALE);
        context.drawImage(image, 0, 0);
        win.URL.revokeObjectURL(url);
        canvas.toBlob(blob => (blob ? resolve(blob) : reject(new Error('The chart could not be drawn.'))), 'image/png');
      };
      image.onerror = () => { win.URL.revokeObjectURL(url); reject(new Error('The chart could not be drawn.')); };
      image.src = url;
    });
  }

  // ---- the shared bar (Download, Copy) ----

  function barButtons() {
    return { download: byId('devlive-data-download'), copy: byId('devlive-data-copy') };
  }

  function resetBar(disabled = false) {
    const { download, copy } = barButtons();
    if (download) { download.textContent = 'Download'; if (disabled) download.disabled = true; }
    if (copy) { copy.textContent = 'Copy'; if (disabled) copy.disabled = true; }
  }

  function targetFormat() {
    const value = byId('devlive-data-to')?.value;
    return core.TARGETS.includes(value) ? value : 'csv';
  }

  function updateBar() {
    if (!isActive()) return;
    const { download, copy } = barButtons();
    if (!download || !copy) return;
    const ready = Boolean(state.table);
    const target = targetFormat();
    const labels = {
      table: [`Download .${target}`, 'Copy', ready && Boolean(state.view), ready && Boolean(state.view) && core.TEXT_TARGETS.includes(target)],
      profile: ['Download profile', 'Copy profile', Boolean(state.profile), Boolean(state.profile)],
      rules: ['Download report', 'Copy report', Boolean(state.ruleResult), Boolean(state.ruleResult)],
      chart: ['Download chart', 'Copy image', Boolean(state.chartResult?.series?.length), Boolean(state.chartResult?.series?.length)],
    }[state.tab];
    [download.textContent, copy.textContent] = labels;
    download.disabled = !labels[2];
    copy.disabled = !labels[3];
  }

  function baseName() {
    return (state.table?.name || 'table').replace(/\.[^.]+$/, '') || 'table';
  }

  // Saving and copying go through the shared result helpers (officekit-results.js); only the status line is ours.
  async function saveBlob(blob, name) {
    try {
      if (typeof win.officekitDownloadResultBlob !== 'function') throw new Error('Download is unavailable. Try again.');
      const outcome = await win.officekitDownloadResultBlob(blob, name);
      if (outcome?.state === 'cancelled') return;
      setStatus(outcome?.state === 'saved' ? `Saved ${outcome.name}.` : `Download started: ${name}.`, 'ok');
    } catch (error) {
      setStatus(error?.message || 'The file could not be saved.', 'bad');
    }
  }

  async function copyValue(value, label) {
    try {
      if (typeof win.officekitCopyResultText !== 'function') throw new Error('Clipboard access is unavailable.');
      await win.officekitCopyResultText(value);
      setStatus(label, 'ok');
    } catch (error) {
      setStatus(error?.message || 'Copy failed.', 'bad');
    }
  }

  async function exportTable() {
    const target = targetFormat();
    const result = await tableCall('/exports', core.exportRequest(state, target), true);
    if (!result.ok) { showError(result.detail || core.MESSAGES.invalidResponse); return null; }
    return { blob: result.blob, name: `${baseName()}.${target}` };
  }

  async function download() {
    if (state.tab === 'table') {
      const file = await exportTable();
      if (file) await saveBlob(file.blob, file.name);
    } else if (state.tab === 'profile' && state.profile) {
      await saveBlob(new Blob([core.toDelimited(core.profileRows(state.profile, state.view?.total_rows ?? state.table.row_count))], { type: 'text/csv' }), `${baseName()}-profile.csv`);
    } else if (state.tab === 'rules' && state.ruleResult) {
      await saveBlob(new Blob([core.toDelimited(core.rulesReportRows(state.rules, state.ruleResult))], { type: 'text/csv' }), `${baseName()}-rules.csv`);
    } else if (state.tab === 'chart' && state.chartResult) {
      try {
        const blob = state.chart.format === 'svg' ? new Blob([chartSvgText()], { type: 'image/svg+xml' }) : await chartPng();
        await saveBlob(blob, `${baseName()}-chart.${state.chart.format}`);
      } catch (error) {
        setStatus(error?.message || 'The chart could not be saved.', 'bad');
      }
    }
  }

  async function copy() {
    if (state.tab === 'table') {
      if (!core.TEXT_TARGETS.includes(targetFormat())) return;
      const file = await exportTable();
      if (file) await copyValue(await file.blob.text(), 'Table copied.');
    } else if (state.tab === 'profile' && state.profile) {
      await copyValue(core.toDelimited(core.profileRows(state.profile, state.view?.total_rows ?? state.table.row_count), '\t'), 'Profile copied.');
    } else if (state.tab === 'rules' && state.ruleResult) {
      await copyValue(core.toDelimited(core.rulesReportRows(state.rules, state.ruleResult), '\t'), 'Report copied.');
    } else if (state.tab === 'chart' && state.chartResult) {
      try {
        if (!win.ClipboardItem || !win.navigator?.clipboard?.write) throw new Error('Copying images is not available here. Use Download chart.');
        await win.navigator.clipboard.write([new win.ClipboardItem({ 'image/png': chartPng() })]);
        setStatus('Chart copied as an image.', 'ok');
      } catch (error) {
        setStatus(error?.message || 'Copy failed.', 'bad');
      }
    }
  }

  // ---- presets (launcher, TB-11) ----

  function applyPreset(preset) {
    if (!preset || typeof preset !== 'object') return;
    if (core.HIGHLIGHTS.includes(preset.highlight)) state.highlight = preset.highlight;
    if (core.TABS.includes(preset.view)) state.tab = preset.view;
    if (core.MODES.includes(preset.mode)) setMode(preset.mode);
    if (state.table && isActive()) { render(); refresh(); }
  }

  function bind() {
    const host = panel();
    if (!host || host.dataset.dataWorkbenchBound === 'true') return;
    host.dataset.dataWorkbenchBound = 'true';
    for (const button of doc.querySelectorAll?.('[data-data-mode]') || []) button.addEventListener('click', () => setMode(button.dataset.dataMode));
    byId('dw-another')?.addEventListener('click', () => byId('devlive-data-file')?.click());
    // The bar is shared with Convert; while exploring, its buttons act on the open tab instead.
    host.addEventListener('click', event => {
      if (!isActive()) return;
      const target = event.target?.closest?.('#devlive-data-download, #devlive-data-copy');
      if (!target) return;
      event.stopPropagation();
      event.preventDefault();
      if (target.disabled) return;
      if (target.id === 'devlive-data-download') download(); else copy();
    }, true);
    byId('devlive-data-to')?.addEventListener('change', updateBar);
    doc.addEventListener('click', event => {
      if (state.menu && !event.target?.closest?.('#dw-menu, [aria-haspopup="menu"]')) closeMenu();
    });
    doc.addEventListener('keydown', event => { if (event.key === 'Escape' && state.menu) closeMenu(); });
    syncModeButtons();
  }

  // Only presets for the converter's data mode (the Clean & explore search entries) are ours.
  win.addEventListener?.('officekit:tool-preset', event => {
    const detail = event?.detail;
    if (detail?.converterMode === 'data_convert') applyPreset(detail.preset);
  });

  win.OfficeKitDataWorkbench = Object.freeze({
    isActive,
    setMode,
    sourceChanged,
    applyPreset,
    selectTab,
    addStep,
    removeStep,
    setHighlight,
    download,
    copy,
    snapshot: () => ({ mode: state.mode, tab: state.tab, steps: [...state.steps], highlight: state.highlight, tableId: state.table?.id || null, rules: [...state.rules] }),
  });
  if (doc.readyState === 'loading') doc.addEventListener('DOMContentLoaded', bind, { once: true });
  else bind();
})(window);
