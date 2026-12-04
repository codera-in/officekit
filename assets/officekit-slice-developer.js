// Developer slice (D04, D10–D11, D15–D17). Keep this register() call first. List destinations one
// `id: { tab: '…', … },` line each: tests/ui-search-routing.test.mjs parses them against the live catalogue.
window.OfficeKitExtensions.register({
  slice: 'developer',
  destinations: {
    json_compare: { tab: 'developer', sliceView: 'compare-json' },
    text_diff: { tab: 'developer', sliceView: 'compare-text' },
    uuid_generator: { tab: 'developer', sliceView: 'uuid' },
    qr_generator: { tab: 'developer', sliceView: 'qr' },
    text_metrics: { tab: 'converter', converterMode: 'developer_tools', developerOperation: 'text_metrics', focusId: 'developer-tools-input' },
    text_case: { tab: 'converter', converterMode: 'developer_tools', developerOperation: 'text_case', focusId: 'developer-tools-input' },
    timestamp_converter: { tab: 'converter', converterMode: 'developer_tools', developerOperation: 'timestamp_convert', focusId: 'developer-tools-input' },
  },
  tabs: ['developer'],
  openView: view => window.OfficeKitDeveloperSlice?.openView(view),
});

// Developer slice logic. Every dynamic value reaches the DOM through textContent or
// setAttribute (P-011); the server never sends markup and the UI never builds HTML strings.
(function developerSlice(win) {
  'use strict';

  const LIMITS = Object.freeze({ text: 1048576, uuidBatch: 1000, uuidName: 1024, zones: 8, qrPayload: 2953, qrSizeMin: 128, qrSizeMax: 2048, compactWidth: 600 });
  const QR_CAPACITY = Object.freeze({ L: 2953, M: 2331, Q: 1663, H: 1273 });
  const PATHS = Object.freeze({
    jsonDiff: '/api/developer/json-diffs',
    textDiff: '/api/developer/text-diffs',
    textCase: '/api/developer/text-case-conversions',
    textAnalysis: '/api/developer/text-analyses',
    timestamp: '/api/developer/timestamp-conversions',
    timeZones: '/api/developer/time-zones',
    uuids: '/api/developer/uuids',
    qr: '/api/developer/qr-codes',
  });
  const MESSAGES = Object.freeze({
    json: 'JSON comparison input is invalid or exceeds supported limits.',
    jsonOriginal: 'Original: JSON comparison input is invalid or exceeds supported limits.',
    jsonChanged: 'Changed: JSON comparison input is invalid or exceeds supported limits.',
    text: 'Text comparison input is invalid, too different, or exceeds supported limits.',
    textInput: 'Text input is invalid or exceeds supported limits.',
    timestamp: 'Timestamp input is invalid, ambiguous or out of range.',
    uuid: 'UUID request is invalid or exceeds the batch limit.',
    qr: 'QR payload is empty, invalid or too long for this error-correction level.',
    empty: 'Enter text to process.',
    gap: 'That local time does not exist in the chosen zone. Nothing is shifted automatically.',
    zones: 'Choose up to eight target zones.',
    tooLarge: 'Input is too large for this operation.',
    network: 'OfficeKit could not reach its local service. Restart OfficeKit and try again.',
    invalidResponse: 'OfficeKit returned an invalid response.',
    copied: 'Copied to the clipboard.',
    copyDenied: 'Copy was denied. Select the text to copy it manually.',
    compared: 'Comparison complete. Nothing is saved.',
  });
  const TIMESTAMP_INPUTS = Object.freeze(['unix_seconds', 'unix_milliseconds', 'unix_microseconds', 'iso_8601', 'local_datetime']);
  const CASE_STYLES = Object.freeze(['lower', 'upper', 'title', 'sentence', 'camel', 'pascal', 'snake', 'kebab', 'constant']);
  const CASE_LOCALES = Object.freeze(['root', 'tr', 'az']);
  const UUID_NAMESPACES = Object.freeze(['dns', 'url', 'oid', 'x500']);
  const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
  const BASE64_PATTERN = /^[A-Za-z0-9+/]+={0,2}$/;
  const SLICE_OPERATIONS = new Set(['text_metrics', 'text_case', 'timestamp_convert']);

  // ---- pure helpers -------------------------------------------------------

  const codePointLength = text => Array.from(text).length;
  const utf8Length = text => new TextEncoder().encode(text).length;

  function oneOf(value, allowed, message) {
    if (!allowed.includes(value)) throw new Error(message);
    return value;
  }

  function requireText(value, limit, message) {
    // The contract limit is UTF-8 bytes (ARCH-2, PM-6): the same unit the server enforces.
    if (typeof value !== 'string' || utf8Length(value) > limit) throw new Error(message);
    return value;
  }

  // The side is named when its text is not JSON, so the user knows which input to fix (UX-13).
  function requireJson(value, message, fieldId) {
    requireText(value, LIMITS.text, message);
    try { JSON.parse(value); } catch {
      const error = new Error(message);
      error.inputError = true;
      error.validationField = fieldId;
      error.validationMessage = 'This JSON is incomplete or invalid. Check its property names, commas and brackets, then compare again.';
      throw error;
    }
    return value;
  }

  function jsonDiffRequest({ original, changed, arrayOrder = 'ordered', numeric = 'value' } = {}) {
    return {
      path: PATHS.jsonDiff,
      body: {
        original: requireJson(original, MESSAGES.jsonOriginal, 'developer-compare-original'),
        changed: requireJson(changed, MESSAGES.jsonChanged, 'developer-compare-changed'),
        array_order: oneOf(arrayOrder, ['ordered', 'unordered'], MESSAGES.json),
        numeric: oneOf(numeric, ['value', 'lexical'], MESSAGES.json),
      },
    };
  }

  function textDiffRequest({ original, changed, whitespace = 'exact', lineEndings = 'normalize', unicodeNfc = false } = {}) {
    return {
      path: PATHS.textDiff,
      body: {
        original: requireText(original, LIMITS.text, MESSAGES.text),
        changed: requireText(changed, LIMITS.text, MESSAGES.text),
        whitespace: oneOf(whitespace, ['exact', 'ignore_trailing', 'ignore_all'], MESSAGES.text),
        line_endings: oneOf(lineEndings, ['normalize', 'exact'], MESSAGES.text),
        unicode_nfc: Boolean(unicodeNfc),
      },
    };
  }

  function textCaseRequest({ text, style, locale = 'root' } = {}) {
    return {
      path: PATHS.textCase,
      body: {
        text: requireText(text, LIMITS.text, MESSAGES.textInput),
        style: oneOf(style, CASE_STYLES, MESSAGES.textInput),
        locale: oneOf(locale, CASE_LOCALES, MESSAGES.textInput),
      },
    };
  }

  function textAnalysisRequest(text) {
    if (text === '') throw new Error(MESSAGES.empty);
    return { path: PATHS.textAnalysis, body: { text: requireText(text, LIMITS.text, MESSAGES.textInput) } };
  }

  function timestampRequest({ value, inputType, sourceZone = '', fold = 'reject', targetZones = [] } = {}) {
    const trimmed = typeof value === 'string' ? value.trim() : '';
    if (trimmed === '' || codePointLength(trimmed) > 64) throw new Error(MESSAGES.timestamp);
    const zones = [...new Set((Array.isArray(targetZones) ? targetZones : []).map(zone => String(zone).trim()).filter(Boolean))];
    if (zones.length < 1 || zones.length > LIMITS.zones) throw new Error(MESSAGES.timestamp);
    const body = { value: trimmed, input_type: oneOf(inputType, TIMESTAMP_INPUTS, MESSAGES.timestamp), target_zones: zones };
    if (inputType === 'local_datetime') {
      const zone = String(sourceZone).trim();
      if (zone === '') throw new Error(MESSAGES.timestamp);
      body.source_zone = zone;
      body.fold = oneOf(fold, ['reject', 'earlier', 'later'], MESSAGES.timestamp);
    }
    return { path: PATHS.timestamp, body };
  }

  function uuidRequest({ version, count = 1, namespace, name, letters = 'lower', style = 'canonical' } = {}) {
    const caseValue = oneOf(letters, ['lower', 'upper'], MESSAGES.uuid);
    const styleValue = oneOf(style, ['canonical', 'braces', 'urn', 'compact'], MESSAGES.uuid);
    if (!Number.isInteger(count) || count < 1 || count > LIMITS.uuidBatch) throw new Error(MESSAGES.uuid);
    if (version === 5) {
      if (count !== 1) throw new Error(MESSAGES.uuid);
      const ns = typeof namespace === 'string' ? namespace.trim().toLowerCase() : '';
      if (!UUID_NAMESPACES.includes(ns) && !UUID_PATTERN.test(ns)) throw new Error(MESSAGES.uuid);
      if (typeof name !== 'string' || name === '' || utf8Length(name) > LIMITS.uuidName) throw new Error(MESSAGES.uuid);
      return { path: PATHS.uuids, body: { version: 5, count: 1, namespace: ns, name, case: caseValue, style: styleValue } };
    }
    oneOf(version, [4, 7], MESSAGES.uuid);
    return { path: PATHS.uuids, body: { version, count, case: caseValue, style: styleValue } };
  }

  function qrRequest({ payload, errorCorrection = 'M', sizePx = 512, format = 'png' } = {}) {
    if (typeof payload !== 'string' || payload === '' || codePointLength(payload) > LIMITS.qrPayload) throw new Error(MESSAGES.qr);
    const ecc = oneOf(errorCorrection, ['L', 'M', 'Q', 'H'], MESSAGES.qr);
    if (utf8Length(payload) > QR_CAPACITY[ecc]) throw new Error(MESSAGES.qr);
    if (!Number.isInteger(sizePx) || sizePx < LIMITS.qrSizeMin || sizePx > LIMITS.qrSizeMax) throw new Error(MESSAGES.qr);
    return {
      path: PATHS.qr,
      body: { payload, error_correction: ecc, size_px: sizePx, format: oneOf(format, ['png', 'svg'], MESSAGES.qr) },
    };
  }

  function qrCapacity(payload, errorCorrection) {
    const limit = QR_CAPACITY[errorCorrection] || QR_CAPACITY.M;
    return { used: utf8Length(payload), limit };
  }

  function expectObject(value) {
    if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error(MESSAGES.invalidResponse);
    return value;
  }

  function parseJsonDiffResponse(data) {
    const body = expectObject(data);
    if (typeof body.equal !== 'boolean' || !Array.isArray(body.changes) || typeof body.truncated !== 'boolean') throw new Error(MESSAGES.invalidResponse);
    expectObject(body.counts);
    return body;
  }

  function parseTextDiffResponse(data) {
    const body = expectObject(data);
    if (typeof body.equal !== 'boolean' || !Array.isArray(body.rows) || typeof body.patch !== 'string') throw new Error(MESSAGES.invalidResponse);
    expectObject(body.stats);
    return body;
  }

  function parseQrResponse(data) {
    const body = expectObject(data);
    if (typeof body.data !== 'string' || (body.format === 'png' && !BASE64_PATTERN.test(body.data))) throw new Error(MESSAGES.invalidResponse);
    if (body.format !== 'png' && body.format !== 'svg') throw new Error(MESSAGES.invalidResponse);
    return body;
  }

  function parseUuidResponse(data) {
    const body = expectObject(data);
    if (!Array.isArray(body.uuids) || !body.uuids.every(item => typeof item === 'string')) throw new Error(MESSAGES.invalidResponse);
    return body;
  }

  function uuidExport(uuids, kind) {
    if (kind === 'csv') return ['uuid', ...uuids].join('\n') + '\n';
    return uuids.join('\n') + '\n';
  }

  function analysisLines(data) {
    const body = expectObject(data);
    return [
      `Graphemes: ${body.graphemes}`,
      `Code points: ${body.code_points}`,
      `UTF-8 bytes: ${body.utf8_bytes}`,
      `UTF-16 units: ${body.utf16_units}`,
      `Words: ${body.words}`,
      `Lines: ${body.lines}`,
      `Blank lines: ${body.blank_lines}`,
      `Whitespace characters: ${body.whitespace}`,
      `Longest line (graphemes): ${body.longest_line_graphemes}`,
    ].join('\n');
  }

  function timestampLines(data) {
    const body = expectObject(data);
    const lines = [
      `Instant (UTC): ${body.instant_utc}`,
      `Unix seconds: ${body.unix_seconds}`,
      `Unix milliseconds: ${body.unix_milliseconds}`,
      `Unix microseconds: ${body.unix_microseconds}`,
    ];
    for (const zone of body.conversions) {
      lines.push(`${zone.zone}: ${zone.local_iso} ${zone.abbreviation} (${zone.offset})${zone.is_dst ? ' daylight saving' : ''}, ${zone.weekday}`);
    }
    for (const warning of body.warnings || []) lines.push(`Warning: ${warning}`);
    return lines.join('\n');
  }

  // ---- DOM helpers (textContent and setAttribute only) -------------------

  const doc = () => win.document;
  const byId = id => doc().getElementById(id);

  function el(tag, props = {}, ...children) {
    const node = doc().createElement(tag);
    for (const [key, value] of Object.entries(props)) {
      if (value === undefined || value === null || value === false) continue;
      if (key === 'text') node.textContent = String(value);
      else if (key === 'className') node.className = String(value);
      else node.setAttribute(key, value === true ? '' : String(value));
    }
    for (const child of children.flat()) {
      if (child === undefined || child === null || child === false) continue;
      node.append(typeof child === 'object' ? child : doc().createTextNode(String(child)));
    }
    return node;
  }

  function setStatus(node, message, isError = false) {
    if (!node) return;
    node.className = isError ? 'ok-action-dock__status ok-dev-error' : 'ok-action-dock__status';
    node.textContent = message;
  }

  function toast(message, state) {
    if (typeof win.showAppFeedbackToast === 'function') win.showAppFeedbackToast(message, state);
  }

  function spanNodes(text, spans, markClass) {
    if (!Array.isArray(spans) || spans.length === 0) return [text];
    const chars = Array.from(text);
    const out = [];
    let cursor = 0;
    for (const span of spans) {
      const start = Math.max(cursor, Math.min(span.start, chars.length));
      const end = Math.max(start, Math.min(span.end, chars.length));
      if (start > cursor) out.push(chars.slice(cursor, start).join(''));
      if (end > start) out.push(el('mark', { className: markClass, text: chars.slice(start, end).join('') }));
      cursor = end;
    }
    if (cursor < chars.length) out.push(chars.slice(cursor).join(''));
    return out;
  }

  // One table row per change: Path, Change (badge) and Original → Changed.
  function jsonChangeNodes(data) {
    const kind = { added: ['ok-dev-badge-add', 'added'], removed: ['ok-dev-badge-rem', 'removed'], changed: ['ok-dev-badge-chg', 'changed'], type_changed: ['ok-dev-badge-type', 'type changed'] };
    const missing = value => value === null || value === undefined;
    return data.changes.map(change => {
      const [badgeClass, badgeText] = kind[change.kind] || ['ok-dev-badge-chg', 'changed'];
      const before = missing(change.before) ? '' : change.before;
      const after = missing(change.after) ? '(missing)' : change.after;
      return el('tr', {},
        el('td', { className: 'font-mono break-all', text: change.path === '' ? '(root)' : change.path }),
        el('td', {}, el('span', { className: `ok-dev-badge ${badgeClass}`, text: badgeText })),
        el('td', { className: 'font-mono break-all', text: `${before} → ${after}`.trim() }));
    });
  }

  function textRowNodes(rows, layout) {
    if (layout === 'unified') {
      const lines = [];
      for (const row of rows) {
        if (row.op === 'equal') lines.push(el('div', { className: 'whitespace-pre-wrap font-mono text-xs', text: ` ${row.left ?? ''}` }));
        if (row.op === 'delete' || row.op === 'change') lines.push(el('div', { className: 'whitespace-pre-wrap font-mono text-xs ok-dev-error', text: `-${row.left ?? ''}` }));
        if (row.op === 'insert' || row.op === 'change') lines.push(el('div', { className: 'whitespace-pre-wrap font-mono text-xs ok-dev-success', text: `+${row.right ?? ''}` }));
      }
      return lines;
    }
    return rows.map(row => el('div', { role: 'row', className: 'grid grid-cols-[3rem_1fr_3rem_1fr] gap-2 border-b ok-dev-line py-1 text-xs' },
      el('span', { className: 'text-right ok-dev-muted', text: row.left_no ?? '' }),
      el('div', { className: 'whitespace-pre-wrap break-all font-mono' + (row.op === 'delete' || row.op === 'change' ? ' ok-dev-del' : '') },
        spanNodes(row.left ?? '', row.left_spans, 'ok-dev-mark-del ')),
      el('span', { className: 'text-right ok-dev-muted', text: row.right_no ?? '' }),
      el('div', { className: 'whitespace-pre-wrap break-all font-mono' + (row.op === 'insert' || row.op === 'change' ? ' ok-dev-ins' : '') },
        spanNodes(row.right ?? '', row.right_spans, 'ok-dev-mark-ins '))));
  }

  // ---- transport ----------------------------------------------------------

  async function postJson(path, body, errorMessage, fetchImpl = win.fetch) {
    let response;
    try {
      response = await fetchImpl(win.officekitApiUrl(path), {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body), cache: 'no-store',
      });
    } catch {
      throw new Error(MESSAGES.network);
    }
    if (response.status === 413) throw new Error(MESSAGES.tooLarge);
    if (!response.ok) throw new Error(errorMessage);
    try {
      return await response.json();
    } catch {
      throw new Error(MESSAGES.invalidResponse);
    }
  }

  async function getJson(path, fetchImpl = win.fetch) {
    const response = await fetchImpl(win.officekitApiUrl(path), { cache: 'no-store' });
    if (!response.ok) throw new Error(MESSAGES.invalidResponse);
    return response.json();
  }

  async function copyText(text, statusNode) {
    try {
      if (!win.navigator?.clipboard?.writeText) throw new Error('Clipboard access is unavailable.');
      await win.navigator.clipboard.writeText(text);
      setStatus(statusNode, MESSAGES.copied);
      toast(MESSAGES.copied, 'success');
    } catch {
      setStatus(statusNode, MESSAGES.copyDenied, true);
      toast(MESSAGES.copyDenied, 'error');
    }
  }

  function saveBlob(content, type, filename) {
    const url = win.URL.createObjectURL(new win.Blob([content], { type }));
    const link = doc().createElement('a');
    link.href = url;
    link.download = filename;
    // Browsers need the anchor in the document before click() starts the download (CR-9).
    doc().body.append(link);
    link.click();
    link.remove();
    win.setTimeout(() => win.URL.revokeObjectURL(url), 30_000);
  }

  // ---- developer select integration (text metrics, change case, timestamp) --

  const fieldState = { zonesLoaded: false };

  function ensureFields() {
    const host = byId('developer-slice-fields');
    if (!host || host.dataset.ready === 'true') return host;
    host.dataset.ready = 'true';
    host.append(
      el('div', { id: 'developer-slice-case-fields', className: 'grid gap-4 md:grid-cols-2', hidden: true },
        el('div', {}, el('label', { for: 'developer-slice-case-style', className: 'block text-sm font-semibold ok-dev-text', text: 'Case style' }),
          selectNode('developer-slice-case-style', [['lower', 'lower case'], ['upper', 'UPPER CASE'], ['title', 'Title Case'], ['sentence', 'Sentence case'], ['camel', 'camelCase'], ['pascal', 'PascalCase'], ['snake', 'snake_case'], ['kebab', 'kebab-case'], ['constant', 'CONSTANT_CASE']])),
        el('div', {}, el('label', { for: 'developer-slice-case-locale', className: 'block text-sm font-semibold ok-dev-text', text: 'Language rules' }),
          selectNode('developer-slice-case-locale', [['root', 'Standard Unicode'], ['tr', 'Turkish (i → İ)'], ['az', 'Azerbaijani (i → İ)']]))),
      el('div', { id: 'developer-slice-time-fields', className: 'grid gap-4 md:grid-cols-3', hidden: true },
        el('div', {}, el('label', { for: 'developer-slice-ts-type', className: 'block text-sm font-semibold ok-dev-text', text: 'Input is' }),
          selectNode('developer-slice-ts-type', [['unix_seconds', 'Unix seconds'], ['unix_milliseconds', 'Unix milliseconds'], ['unix_microseconds', 'Unix microseconds'], ['iso_8601', 'ISO 8601 with offset'], ['local_datetime', 'Local date and time in a zone']])),
        el('div', {},
          el('div', { className: 'flex items-baseline justify-between gap-2' },
            el('label', { for: 'developer-slice-ts-value', className: 'block text-sm font-semibold ok-dev-text', text: 'Value' }),
            el('button', { id: 'developer-slice-ts-now', type: 'button', className: 'ok-text-link', text: 'Use now' })),
          el('input', { id: 'developer-slice-ts-value', type: 'text', className: 'mt-1 block w-full rounded-lg border ok-dev-control-line ok-dev-surface px-3 py-2 font-mono text-sm', placeholder: 'Unix value, ISO 8601 text, or local date and time', autocomplete: 'off', spellcheck: 'false' }),
          el('p', { id: 'developer-slice-ts-gap-guidance', className: 'mt-1 text-sm ok-calc-error', role: 'alert', 'data-officekit-no-bug-report': 'true', hidden: true })),
        el('div', {}, el('label', { for: 'developer-slice-ts-source', className: 'block text-sm font-semibold ok-dev-text', text: 'Source zone (local date and time only)' }),
          el('input', { id: 'developer-slice-ts-source', type: 'text', list: 'developer-slice-zones', className: 'mt-1 block w-full rounded-lg border ok-dev-control-line ok-dev-surface px-3 py-2 font-mono text-sm', placeholder: 'America/New_York', disabled: true, autocomplete: 'off' })),
        el('div', { className: 'md:col-span-3' },
          el('div', { className: 'flex items-baseline justify-between gap-2' },
            el('span', { className: 'block text-sm font-semibold ok-dev-text', text: 'Show in' }),
            el('button', { id: 'developer-slice-ts-add', type: 'button', className: 'ok-text-link', text: '+ Add zone' })),
          el('div', { id: 'developer-slice-ts-zones', className: 'mt-2 flex flex-wrap gap-2' }),
          el('input', { id: 'developer-slice-ts-zone-input', type: 'text', list: 'developer-slice-zones', hidden: true, placeholder: 'Zone name, for example Asia/Tokyo', autocomplete: 'off', className: 'mt-2 block w-full rounded-lg border ok-dev-control-line ok-dev-surface px-3 py-2 font-mono text-sm' }),
          el('p', { className: 'hint ok-dev-muted text-xs', text: 'Unix seconds 1700000000 · milliseconds 1700000000000 · microseconds 1700000000000000' }))),
      el('datalist', { id: 'developer-slice-zones' }),
    );
    byId('developer-slice-ts-type').addEventListener('change', syncTimeFields);
    byId('developer-slice-ts-value').addEventListener('input', clearTimestampGapGuidance);
    byId('developer-slice-ts-now').addEventListener('click', fillNow);
    byId('developer-slice-ts-add').addEventListener('click', showZoneInput);
    byId('developer-slice-ts-zone-input').addEventListener('change', commitZoneInput);
    return host;
  }

  function selectNode(id, options) {
    return el('select', { id, className: 'mt-1 w-full rounded-lg border ok-dev-control-line ok-dev-surface px-3 py-2 text-sm' },
      options.map(([value, label]) => el('option', { value, text: label })));
  }

  function syncTimeFields() {
    clearTimestampGapGuidance();
    const isLocal = byId('developer-slice-ts-type').value === 'local_datetime';
    byId('developer-slice-ts-source').disabled = !isLocal;
    if (isLocal && !byId('developer-slice-ts-source').value) byId('developer-slice-ts-source').value = localZone();
    if (!fieldState.zonesLoaded) loadZones();
  }

  // ---- timestamp zones, fold and result ------------------------------------

  const tsState = { zones: [], fold: 'reject', value: '', ambiguousFor: null };

  function localZone() {
    const zone = typeof win.officekitLocalTimeZone === 'function' ? win.officekitLocalTimeZone() : Intl.DateTimeFormat().resolvedOptions().timeZone;
    return zone || 'UTC';
  }

  function renderZoneChips() {
    byId('developer-slice-ts-zones').replaceChildren(...tsState.zones.map(zone => {
      const remove = el('button', { type: 'button', className: 'ok-row-action', 'aria-label': `Remove ${zone}`, text: '×' });
      remove.addEventListener('click', () => removeZone(zone));
      return el('span', { className: 'ok-chip' }, zone === localZone() && zone !== 'UTC' ? `${zone} (this Mac)` : zone, remove);
    }));
  }

  // The default list is UTC and this Mac's zone; Add zone appends one more (up to eight).
  function resetZones() {
    tsState.zones = localZone() === 'UTC' ? ['UTC'] : ['UTC', localZone()];
    renderZoneChips();
  }

  function removeZone(zone) {
    tsState.zones = tsState.zones.filter(item => item !== zone);
    renderZoneChips();
  }

  function showZoneInput() {
    const input = byId('developer-slice-ts-zone-input');
    input.hidden = false;
    input.value = '';
    input.focus?.();
  }

  function commitZoneInput() {
    const input = byId('developer-slice-ts-zone-input');
    const zone = input.value.trim();
    input.hidden = true;
    input.value = '';
    if (!zone || tsState.zones.includes(zone)) return;
    if (tsState.zones.length >= LIMITS.zones) {
      setStatus(byId('developer-tools-status'), MESSAGES.zones, true);
      return;
    }
    tsState.zones = [...tsState.zones, zone];
    renderZoneChips();
  }

  const alertNode = (kind, ...children) => el('div', { role: 'alert', className: `ok-dev-alert ok-dev-alert-${kind}` }, ...children);

  function timestampTable(data) {
    return el('table', { className: 'ok-dev-table', 'aria-label': 'Converted times' },
      el('thead', {}, el('tr', {}, el('th', { text: 'Zone' }), el('th', { text: 'Date and time' }), el('th', { text: 'Offset' }), el('th', { text: 'Note' }))),
      el('tbody', {}, data.conversions.map(zone => el('tr', {},
        el('td', { text: zone.zone }),
        el('td', { className: 'font-mono break-all', text: zone.local_iso }),
        el('td', { className: 'font-mono', text: zone.abbreviation === 'UTC' ? zone.offset : `${zone.abbreviation} ${zone.offset}` }),
        el('td', { text: zone.abbreviation === 'UTC' ? zone.weekday : `${zone.weekday} · ${zone.is_dst ? 'daylight' : 'standard'} time` })))));
  }

  function foldGroup(earlierOffset, laterOffset) {
    const group = el('div', { role: 'group', 'aria-label': 'Which occurrence', className: 'mt-2 inline-flex rounded-lg border ok-dev-control-line p-0.5' });
    for (const [fold, label, offset] of [['earlier', 'Earlier', earlierOffset], ['later', 'Later', laterOffset]]) {
      const button = el('button', { type: 'button', className: 'ok-segment rounded-md px-3 py-1.5 text-sm font-semibold', 'aria-pressed': String(tsState.fold === fold), text: offset ? `${label} (${offset})` : label });
      button.addEventListener('click', () => chooseFold(fold));
      group.append(button);
    }
    return group;
  }

  function offsetOf(data) {
    const zone = byId('developer-slice-ts-source').value;
    return data.conversions.find(item => item.zone === zone)?.offset;
  }

  function renderTimestamp(data, value, ambiguous) {
    const inputType = byId('developer-slice-ts-type').value;
    const nodes = [];
    if (ambiguous) {
      const zone = byId('developer-slice-ts-source').value;
      nodes.push(alertNode('warn', `${value.split('T').pop()} happens twice in ${zone}. Choose which one you mean.`));
      nodes.push(foldGroup(ambiguous.earlier, ambiguous.later));
    }
    for (const warning of data.warnings || []) {
      if (warning === 'magnitude_suggests_milliseconds' && inputType === 'unix_seconds') {
        nodes.push(alertNode('warn', `${value} read as Unix seconds is ${data.instant_utc}. This looks like milliseconds. `,
          readAsAction('Read as milliseconds', 'unix_milliseconds')));
      } else if (warning === 'magnitude_suggests_seconds' && inputType === 'unix_milliseconds') {
        nodes.push(alertNode('warn', `${value} read as Unix milliseconds is ${data.instant_utc}. This looks like seconds. `,
          readAsAction('Read as seconds', 'unix_seconds')));
      }
    }
    nodes.push(timestampTable(data));
    showSliceResult(el('div', {}, nodes));
  }

  function readAsAction(label, type) {
    const action = el('button', { type: 'button', className: 'ok-text-link', text: label });
    action.addEventListener('click', () => {
      byId('developer-slice-ts-type').value = type;
      syncTimeFields();
      convertFromUi();
    });
    return action;
  }

  function renderGap(value, zone) {
    const field = byId('developer-slice-ts-value');
    const guidance = byId('developer-slice-ts-gap-guidance');
    field.setAttribute('aria-invalid', 'true');
    field.setAttribute('aria-describedby', guidance.id);
    guidance.hidden = false;
    guidance.textContent = `This local time does not exist in ${zone} because clocks move forward. Choose a later time.`;
  }

  function clearTimestampGapGuidance() {
    const field = byId('developer-slice-ts-value');
    const guidance = byId('developer-slice-ts-gap-guidance');
    if (!field || !guidance || guidance.hidden) return;
    field.removeAttribute('aria-invalid');
    field.removeAttribute('aria-describedby');
    guidance.hidden = true;
    guidance.textContent = '';
  }

  async function requestTimestamp(value, fold) {
    const request = timestampRequest({
      value,
      inputType: byId('developer-slice-ts-type').value,
      sourceZone: byId('developer-slice-ts-source').value,
      fold,
      targetZones: tsState.zones,
    });
    return expectObject(await postJson(request.path, request.body, MESSAGES.timestamp));
  }

  async function tryTimestamp(value, fold) {
    try { return await requestTimestamp(value, fold); } catch { return null; }
  }

  // A local time that reject refuses is either ambiguous (both folds convert) or a DST gap (neither does).
  async function convertTimestamp(value) {
    tsState.value = value;
    const fold = tsState.ambiguousFor === value ? tsState.fold : 'reject';
    // Validation errors surface before any probe, so they never read as a DST gap.
    timestampRequest({ value, inputType: byId('developer-slice-ts-type').value, sourceZone: byId('developer-slice-ts-source').value, fold, targetZones: tsState.zones });
    try {
      const data = await requestTimestamp(value, fold);
      renderTimestamp(data, value, fold === 'reject' ? null : tsState.offsets);
      return timestampLines(data);
    } catch (error) {
      if (fold !== 'reject' || byId('developer-slice-ts-type').value !== 'local_datetime' || error.message !== MESSAGES.timestamp) throw error;
      const earlier = await tryTimestamp(value, 'earlier');
      const later = await tryTimestamp(value, 'later');
      if (earlier && later) {
        tsState.ambiguousFor = value;
        tsState.fold = 'earlier';
        tsState.offsets = { earlier: offsetOf(earlier), later: offsetOf(later) };
        renderTimestamp(earlier, value, tsState.offsets);
        return timestampLines(earlier);
      }
      tsState.ambiguousFor = null;
      if (/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/.test(value.trim())) {
        renderGap(value.trim(), byId('developer-slice-ts-source').value);
        const error = new Error(MESSAGES.gap);
        error.inputError = true;
        error.validationField = 'developer-slice-ts-value';
        error.validationGuidance = 'developer-slice-ts-gap-guidance';
        throw error;
      }
      throw error;
    }
  }

  async function chooseFold(fold) {
    tsState.fold = fold;
    await convertFromUi();
  }

  async function convertFromUi() {
    const status = byId('developer-tools-status');
    try {
      await convertTimestamp(byId('developer-slice-ts-value').value);
      setStatus(status, 'Converted locally.');
    } catch (error) {
      setStatus(status, error.message, true);
    }
  }

  async function loadZones() {
    fieldState.zonesLoaded = true;
    try {
      const data = await getJson(PATHS.timeZones);
      const list = byId('developer-slice-zones');
      if (!list || !Array.isArray(data.zones)) return;
      list.replaceChildren(...data.zones.map(zone => el('option', { value: zone })));
    } catch {
      fieldState.zonesLoaded = false;
    }
  }

  function fillNow() {
    clearTimestampGapGuidance();
    const type = byId('developer-slice-ts-type').value;
    const now = Date.now();
    const values = {
      unix_seconds: String(Math.floor(now / 1000)),
      unix_milliseconds: String(now),
      unix_microseconds: String(now * 1000),
      iso_8601: new Date(now).toISOString(),
      local_datetime: new Date(now - new Date(now).getTimezoneOffset() * 60000).toISOString().slice(0, 16),
    };
    byId('developer-slice-ts-value').value = values[type] || '';
  }

  // The slice result (stat grid, timestamp table) sits under the input. Text metrics replaces the text result.
  function clearSliceResult() {
    const result = byId('developer-slice-result');
    if (!result) return;
    const outputLabel = byId('developer-tools-output-label');
    if (result.parentNode && outputLabel?.parentNode === result.parentNode) result.parentNode.insertBefore(result, outputLabel);
    result.replaceChildren();
    result.hidden = true;
  }

  // Clear empties the slice result and resets the timestamp value, the fold choice and the zone chips.
  // Run uses clearSliceResult only, so a failed run never leaves a stale table or grid behind (UX-18).
  function clearSlice() {
    clearSliceResult();
    clearTimestampGapGuidance();
    tsState.value = '';
    tsState.ambiguousFor = null;
    tsState.fold = 'reject';
    const value = byId('developer-slice-ts-value');
    if (value) value.value = '';
    if (byId('developer-slice-ts-zones')) resetZones();
  }

  // The approved Convert timestamp frame shows Run locally and Copy result only, so its result is not offered as a download (UX-20).
  function offersDownload(operation) {
    return operation !== 'timestamp_convert';
  }

  function showSliceResult(node) {
    const result = byId('developer-slice-result');
    result.replaceChildren(node);
    result.hidden = false;
  }

  function showMetricsResult(node) {
    showSliceResult(node);
    const result = byId('developer-slice-result');
    const inputLabel = byId('developer-tools-input-label');
    if (result.parentNode && inputLabel?.parentNode?.parentNode === result.parentNode) result.parentNode.insertBefore(result, inputLabel.parentNode);
    result.scrollIntoView?.({ block: 'start' });
  }

  const METRIC_TILES = Object.freeze([
    ['graphemes', 'Characters you see (graphemes)'],
    ['code_points', 'Unicode code points'],
    ['utf8_bytes', 'UTF-8 bytes'],
    ['words', 'Words'],
    ['lines', 'Lines'],
    ['blank_lines', 'Blank lines'],
  ]);
  const METRIC_RULES = 'Graphemes follow Unicode extended grapheme clusters, so 👩‍👩‍👧 counts as 1. Words are whitespace-separated runs that contain a letter or number; text without spaces, such as Chinese or Japanese, counts as one word per run. Lines split on LF, CRLF, CR, U+2028 and U+2029, and a final line break does not add a line.';

  function metricsNodes(data) {
    const body = expectObject(data);
    return el('div', {},
      el('div', { className: 'grid grid-cols-2 gap-2 sm:grid-cols-3', 'aria-label': 'Text metrics' },
        METRIC_TILES.map(([key, label]) => el('div', { className: 'ok-dev-stat' }, el('b', { text: String(body[key]) }), el('span', { text: label })))),
      el('details', { className: 'ok-dev-details' }, el('summary', { text: 'How these are counted' }), el('p', { className: 'ok-dev-muted text-xs', text: METRIC_RULES })));
  }

  function syncOperation(operation) {
    const host = ensureFields();
    if (!host) return;
    const isSlice = SLICE_OPERATIONS.has(operation);
    host.hidden = !isSlice;
    clearSliceResult();
    // Text metrics and Convert timestamp show their own result, so the text result and the Input are not drawn.
    const ownResult = operation === 'text_metrics' || operation === 'timestamp_convert';
    byId('developer-tools-output').hidden = ownResult;
    byId('developer-tools-output-label').hidden = ownResult;
    byId('developer-tools-input').hidden = operation === 'timestamp_convert';
    byId('developer-tools-input-label').hidden = operation === 'timestamp_convert';
    if (operation === 'text_case') byId('developer-tools-hint').textContent = 'Some characters change length, for example ß becomes SS.';
    byId('developer-slice-case-fields').hidden = operation !== 'text_case';
    byId('developer-slice-time-fields').hidden = operation !== 'timestamp_convert';
    if (operation === 'timestamp_convert') {
      syncTimeFields();
      if (tsState.zones.length === 0) resetZones();
    }
  }

  // The value the slice reads from its own field instead of the shared Input (Convert timestamp).
  function inputFor(operation) {
    return operation === 'timestamp_convert' ? byId('developer-slice-ts-value').value : undefined;
  }

  async function runSliceOperation(operation, input) {
    ensureFields();
    if (operation === 'text_metrics') {
      const request = textAnalysisRequest(input);
      const data = await postJson(request.path, request.body, MESSAGES.textInput);
      showMetricsResult(metricsNodes(data));
      return analysisLines(data);
    }
    if (operation === 'text_case') {
      const request = textCaseRequest({ text: input, style: byId('developer-slice-case-style').value, locale: byId('developer-slice-case-locale').value });
      const data = await postJson(request.path, request.body, MESSAGES.textInput);
      return expectObject(data).result;
    }
    if (operation === 'timestamp_convert') return convertTimestamp(input);
    throw new Error('Choose a supported developer-tool operation.');
  }

  // ---- compare panel ------------------------------------------------------

  const compareState = { mode: 'json', layout: 'side', json: null, text: null, textStale: false };

  function labelled(id, label, ...controls) {
    return el('div', {}, el('label', { for: id, className: 'block text-sm font-semibold ok-dev-text', text: label }), ...controls);
  }

  function areaNode(id, label) {
    return labelled(id, label,
      el('textarea', { id, rows: 10, spellcheck: 'false', maxlength: LIMITS.text, className: 'mt-1 w-full rounded-xl border ok-dev-control-line ok-dev-surface p-3 font-mono text-sm' }),
      el('p', { id: `${id}-guidance`, role: 'alert', 'data-officekit-no-bug-report': 'true', hidden: true, className: 'mt-1 text-sm ok-calc-error' }));
  }

  function modeButton(mode, label) {
    return el('button', { type: 'button', 'data-compare-mode': mode, 'aria-pressed': mode === compareState.mode ? 'true' : 'false', className: 'ok-segment rounded-md px-3 py-1.5 text-sm font-semibold', text: label });
  }

  function buildCompare(root) {
    const section = el('section', { id: 'developer-compare-panel', 'aria-label': 'Compare', className: 'ok-dev-panel p-6 space-y-4' },
      el('h2', { className: 'ok-dev-title font-bold ok-dev-text', text: 'Compare' }),
      el('p', { className: 'text-sm ok-dev-muted', text: 'Compare JSON by structure, or text line by line. Input stays on this computer and is not saved.' }),
      el('div', { className: 'flex flex-wrap items-center justify-between gap-2' },
        el('div', { role: 'group', 'aria-label': 'Comparison type', className: 'inline-flex rounded-lg border ok-dev-control-line p-0.5', id: 'developer-compare-mode' }, modeButton('json', 'JSON'), modeButton('text', 'Text')),
        el('div', { className: 'flex items-center gap-4' },
          el('button', { type: 'button', id: 'developer-compare-swap', className: 'ok-text-link', text: 'Swap' }),
          el('button', { type: 'button', id: 'developer-compare-clear', className: 'ok-text-link', text: 'Clear' }))),
      el('div', { className: 'grid gap-4 md:grid-cols-2' }, areaNode('developer-compare-original', 'Original'), areaNode('developer-compare-changed', 'Changed')),
      el('details', { id: 'developer-compare-json-details', open: true, className: 'ok-dev-details' }, el('summary', { text: 'Options' }),
        el('div', { id: 'developer-compare-json-options', className: 'grid gap-4 md:grid-cols-2' },
          labelled('developer-compare-array', 'Array order', selectNode('developer-compare-array', [['ordered', 'Order matters (align items)'], ['unordered', 'Ignore order (compare as sets)']])),
          labelled('developer-compare-numbers', 'Numbers', selectNode('developer-compare-numbers', [['value', 'Compare values (1 equals 1.0)'], ['lexical', 'Compare as written (1 differs from 1.0)']]))),
        el('p', { className: 'ok-dev-muted text-xs', text: 'Object key order is always ignored. Duplicate keys, NaN and Infinity are rejected.' })),
      el('details', { id: 'developer-compare-text-details', hidden: true, className: 'ok-dev-details' }, el('summary', { text: 'Options: whitespace, line endings, Unicode' }),
        el('div', { id: 'developer-compare-text-options', className: 'grid gap-4 md:grid-cols-3' },
          labelled('developer-compare-whitespace', 'Whitespace', selectNode('developer-compare-whitespace', [['exact', 'Compare exactly'], ['ignore_trailing', 'Ignore trailing spaces'], ['ignore_all', 'Ignore all whitespace']])),
          labelled('developer-compare-eol', 'Line endings', selectNode('developer-compare-eol', [['normalize', 'Treat CRLF, CR, LF alike'], ['exact', 'Compare exactly']])),
          labelled('developer-compare-nfc', 'Unicode', selectNode('developer-compare-nfc', [['as_typed', 'Compare as typed'], ['nfc', 'Normalize (NFC) first']])))),
      el('div', { role: 'group', 'aria-label': 'Result layout', id: 'developer-compare-layout', hidden: true, className: 'inline-flex rounded-lg border ok-dev-control-line p-0.5' },
        el('button', { type: 'button', 'data-compare-layout': 'side', 'aria-pressed': 'true', className: 'ok-segment rounded-md px-3 py-1.5 text-sm font-semibold', text: 'Side by side' }),
        el('button', { type: 'button', 'data-compare-layout': 'unified', 'aria-pressed': 'false', className: 'ok-segment rounded-md px-3 py-1.5 text-sm font-semibold', text: 'Unified' })),
      el('footer', { className: 'ok-action-dock', 'aria-label': 'Compare actions' },
        el('p', { id: 'developer-compare-status', role: 'status', 'aria-live': 'polite', className: 'ok-action-dock__status' }),
        el('div', { className: 'ok-action-dock__controls flex flex-wrap items-center gap-2' },
          el('button', { type: 'button', id: 'developer-compare-run', className: 'rounded-xl  px-4 py-2.5 text-sm font-semibold  btn btn-primary', text: 'Compare' }),
          el('button', { type: 'button', id: 'developer-compare-copy', disabled: true, hidden: true, className: 'rounded-xl border ok-dev-control-line px-4 py-2.5 text-sm font-semibold ok-dev-text btn btn-ghost', text: 'Copy result' }),
          el('select', { id: 'developer-compare-format', 'aria-label': 'Download format', hidden: true, className: 'rounded-lg border ok-dev-control-line px-2 py-2 text-sm' },
            el('option', { value: 'patch', text: '.patch' }), el('option', { value: 'markdown', text: 'Markdown' })),
          el('button', { type: 'button', id: 'developer-compare-download', disabled: true, hidden: true, className: 'rounded-xl border ok-dev-control-line px-4 py-2.5 text-sm font-semibold ok-dev-text btn btn-ghost', text: 'Download' }))),
      el('div', { id: 'developer-compare-results', 'aria-live': 'polite', className: 'space-y-2' }));
    root.append(section);
    if (typeof win.ResizeObserver === 'function') {
      new win.ResizeObserver(entries => { for (const entry of entries) applyCompactWidth(entry.contentRect.width); }).observe(section);
    }
    section.querySelectorAll('[data-compare-mode]').forEach(node => node.addEventListener('click', () => setCompareMode(node.dataset.compareMode)));
    for (const fieldId of ['developer-compare-original', 'developer-compare-changed']) {
      byId(fieldId).addEventListener('input', () => {
        clearCompareFieldError(fieldId);
        const status = byId('developer-compare-status');
        status.removeAttribute('data-officekit-no-bug-report');
        if (compareState.mode === 'text') markTextDiffStale();
        else setStatus(status, '');
      });
    }
    for (const fieldId of ['developer-compare-whitespace', 'developer-compare-eol', 'developer-compare-nfc']) {
      byId(fieldId).addEventListener('change', markTextDiffStale);
    }
    section.querySelectorAll('[data-compare-layout]').forEach(node => node.addEventListener('click', () => setCompareLayout(node.dataset.compareLayout)));
    byId('developer-compare-run').addEventListener('click', runCompare);
    byId('developer-compare-clear').addEventListener('click', clearCompare);
    byId('developer-compare-swap').addEventListener('click', swapCompare);
    byId('developer-compare-copy').addEventListener('click', copyCompare);
    byId('developer-compare-download').addEventListener('click', downloadCompare);
  }

  function setCompareMode(mode) {
    compareState.mode = mode === 'text' ? 'text' : 'json';
    clearCompareValidation();
    const status = byId('developer-compare-status');
    status.removeAttribute('data-officekit-no-bug-report');
    setStatus(status, '');
    doc().querySelectorAll('[data-compare-mode]').forEach(node => node.setAttribute('aria-pressed', String(node.dataset.compareMode === compareState.mode)));
    byId('developer-compare-json-details').hidden = compareState.mode !== 'json';
    byId('developer-compare-text-details').hidden = compareState.mode !== 'text';
    byId('developer-compare-copy').textContent = compareState.mode === 'text' ? 'Copy patch' : 'Copy differences';
    byId('developer-compare-download').textContent = compareState.mode === 'text' ? 'Download' : 'Download JSON';
    byId('developer-compare-layout').hidden = compareState.mode !== 'text' || (compareState.width ?? Infinity) <= LIMITS.compactWidth;
    byId('developer-compare-format').hidden = compareState.mode !== 'text';
    clearCompareResults();
  }

  // Below the compact width the text diff is unified only, and Side by side is not offered (UX-9).
  function layoutFor(width, requested) {
    if (width <= LIMITS.compactWidth) return 'unified';
    return requested === 'unified' ? 'unified' : 'side';
  }

  function applyCompactWidth(width) {
    compareState.width = width;
    byId('developer-compare-layout').hidden = compareState.mode !== 'text' || width <= LIMITS.compactWidth;
    if (compareState.text) renderTextResult(compareState.text);
  }

  function setCompareLayout(layout) {
    compareState.layout = layout === 'unified' ? 'unified' : 'side';
    doc().querySelectorAll('[data-compare-layout]').forEach(node => node.setAttribute('aria-pressed', String(node.dataset.compareLayout === compareState.layout)));
    if (compareState.text) renderTextResult(compareState.text);
  }

  function clearCompareResults() {
    compareState.json = null;
    compareState.text = null;
    compareState.textStale = false;
    byId('developer-compare-results').replaceChildren();
    byId('developer-compare-copy').disabled = true;
    byId('developer-compare-download').disabled = true;
    byId('developer-compare-copy').hidden = true;
    byId('developer-compare-download').hidden = true;
  }

  function clearCompareFieldError(fieldId) {
    const field = byId(fieldId);
    const guidance = byId(`${fieldId}-guidance`);
    field.removeAttribute('aria-invalid');
    field.removeAttribute('aria-describedby');
    if (guidance) { guidance.hidden = true; guidance.textContent = ''; }
  }

  function clearCompareValidation() {
    clearCompareFieldError('developer-compare-original');
    clearCompareFieldError('developer-compare-changed');
  }

  function showCompareFieldError(fieldId, message) {
    const field = byId(fieldId);
    const guidance = byId(`${fieldId}-guidance`);
    field.setAttribute('aria-invalid', 'true');
    field.setAttribute('aria-describedby', guidance.id);
    guidance.hidden = false;
    guidance.textContent = message;
  }

  function markTextDiffStale() {
    if (compareState.mode !== 'text' || !compareState.text || compareState.textStale) return;
    compareState.textStale = true;
    byId('developer-compare-copy').disabled = true;
    byId('developer-compare-download').disabled = true;
    setStatus(byId('developer-compare-status'), 'Inputs changed. Compare again to update the result.');
    renderTextResult(compareState.text);
  }

  function clearCompare() {
    byId('developer-compare-original').value = '';
    byId('developer-compare-changed').value = '';
    clearCompareResults();
    setStatus(byId('developer-compare-status'), '');
  }

  function swapCompare() {
    const original = byId('developer-compare-original');
    const changed = byId('developer-compare-changed');
    [original.value, changed.value] = [changed.value, original.value];
    clearCompareResults();
  }

  function renderJsonResult(data) {
    const results = byId('developer-compare-results');
    results.replaceChildren();
    if (data.equal) {
      results.append(el('p', { className: 'text-sm font-semibold ok-dev-success', text: 'No differences. The two JSON documents are equal (key order ignored).' }));
      return;
    }
    const count = data.changes.length;
    results.append(el('p', { className: 'text-sm font-semibold ok-dev-text', text: `${count} ${count === 1 ? 'difference' : 'differences'} · keys reordered (ignored)` }));
    if (data.truncated) results.append(el('p', { className: 'text-sm font-semibold ok-dev-warning', text: 'Only the first 10,000 differences are shown.' }));
    results.append(el('table', { className: 'ok-dev-table', 'aria-label': 'JSON differences' },
      el('thead', {}, el('tr', {}, el('th', { text: 'Path' }), el('th', { text: 'Change' }), el('th', { text: 'Original → Changed' }))),
      el('tbody', {}, jsonChangeNodes(data))));
  }

  function renderTextResult(data) {
    const results = byId('developer-compare-results');
    results.replaceChildren();
    if (compareState.textStale) {
      results.append(el('div', { role: 'status', className: 'ok-dev-alert ok-dev-alert-warn', text: 'Inputs changed — compare again to update. The result below uses the previous text. Copy and Download are paused until you compare again.' }));
      results.append(el('h3', { className: 'text-sm font-semibold ok-dev-text', text: 'Previous comparison' }));
    }
    if (data.equal) {
      results.append(el('p', { className: 'text-sm font-semibold ok-dev-success', text: 'No differences. The texts are equal under the chosen options.' }));
      return;
    }
    results.append(el('p', { className: 'text-sm font-semibold ok-dev-text', text: `${data.stats.deleted} deleted · ${data.stats.changed} changed · ${data.stats.inserted} inserted` }));
    results.append(el('div', { className: 'max-h-96 overflow-auto rounded-xl border ok-dev-line p-3' }, textRowNodes(data.rows, layoutFor(compareState.width ?? Infinity, compareState.layout))));
    results.append(el('p', { className: 'ok-dev-muted text-xs', text: 'Content is always shown as text. Markup in either input is never run.' }));
  }

  function renderCompareError(message) {
    const results = byId('developer-compare-results');
    results.replaceChildren(el('p', { role: 'alert', className: 'text-sm ok-dev-error', text: message }));
  }

  async function runCompare() {
    const status = byId('developer-compare-status');
    const run = byId('developer-compare-run');
    run.disabled = true;
    clearCompareResults();
    clearCompareValidation();
    status.removeAttribute('data-officekit-no-bug-report');
    try {
      const original = byId('developer-compare-original').value;
      const changed = byId('developer-compare-changed').value;
      if (compareState.mode === 'json') {
        const request = jsonDiffRequest({ original, changed, arrayOrder: byId('developer-compare-array').value, numeric: byId('developer-compare-numbers').value });
        const data = parseJsonDiffResponse(await postJson(request.path, request.body, MESSAGES.json));
        compareState.json = data;
        renderJsonResult(data);
        setStatus(status, data.equal ? 'Compared locally. No differences.' : `Compared locally. ${data.changes.length} ${data.changes.length === 1 ? 'difference' : 'differences'}.`);
        byId('developer-compare-copy').disabled = false;
        byId('developer-compare-download').disabled = false;
        byId('developer-compare-copy').hidden = false;
        byId('developer-compare-download').hidden = false;
        return;
      } else {
        const request = textDiffRequest({
          original,
          changed,
          whitespace: byId('developer-compare-whitespace').value,
          lineEndings: byId('developer-compare-eol').value,
          unicodeNfc: byId('developer-compare-nfc').value === 'nfc',
        });
        const data = parseTextDiffResponse(await postJson(request.path, request.body, MESSAGES.text));
        compareState.text = data;
        compareState.textStale = false;
        renderTextResult(data);
      }
      byId('developer-compare-copy').disabled = false;
      byId('developer-compare-download').disabled = false;
      byId('developer-compare-copy').hidden = false;
      byId('developer-compare-download').hidden = false;
      setStatus(status, MESSAGES.compared);
    } catch (error) {
      if (error?.inputError && error.validationField) {
        showCompareFieldError(error.validationField, error.validationMessage);
        status.setAttribute('data-officekit-no-bug-report', 'true');
        setStatus(status, 'Correct the highlighted JSON before comparing.', true);
      } else {
        renderCompareError(error.message);
        setStatus(status, error.message, true);
      }
    } finally {
      run.disabled = false;
    }
  }

  function compareOutput() {
    if (compareState.mode === 'text') return compareState.text ? compareState.text.patch : '';
    if (!compareState.json || compareState.json.changes.length === 0) return '';
    return compareState.json.changes.map(change => `${change.path || '(root)'} ${change.kind} ${change.before ?? ''} -> ${change.after ?? ''}`).join('\n') + '\n';
  }

  function copyCompare() {
    if (compareState.mode === 'text' && compareState.textStale) return;
    const output = compareOutput();
    if (output) copyText(output, byId('developer-compare-status'));
  }

  // Markdown wraps the patch in a fence longer than any backtick run inside it.
  function markdownFence(patch) {
    const longest = Math.max(0, ...(patch.match(/`+/g) || []).map(run => run.length));
    const fence = '`'.repeat(Math.max(3, longest + 1));
    return `${fence}diff\n${patch}${fence}\n`;
  }

  function downloadCompare() {
    if (compareState.mode === 'json') {
      if (!compareState.json || compareState.json.changes.length === 0) return;
      saveBlob(`${JSON.stringify({ counts: compareState.json.counts, changes: compareState.json.changes }, null, 2)}\n`, 'application/json;charset=utf-8', 'officekit-json-differences.json');
      return;
    }
    if (compareState.mode === 'text' && compareState.textStale) return;
    const output = compareOutput();
    if (!output) return;
    if (compareState.mode === 'text') {
      if (byId('developer-compare-format').value === 'markdown') saveBlob(markdownFence(output), 'text/markdown;charset=utf-8', 'officekit-text.md');
      else saveBlob(output, 'text/x-diff;charset=utf-8', 'officekit-text.patch');
    } else saveBlob(output, 'text/plain;charset=utf-8', 'officekit-json-changes.txt');
  }

  // ---- UUID panel ---------------------------------------------------------

  const uuidState = { uuids: [], countBeforeV5: null };

  function buildUuid(root) {
    const section = el('section', { id: 'developer-uuid-panel', 'aria-label': 'UUID generator', className: 'ok-dev-panel p-6 space-y-4' },
      el('h2', { className: 'ok-dev-title font-bold ok-dev-text', text: 'UUID generator' }),
      el('p', { className: 'text-sm ok-dev-muted', text: 'Generate up to 1,000 UUIDs on this computer. Version 4 and 7 are random identifiers, not secrets.' }),
      el('div', { className: 'grid gap-4 md:grid-cols-2' },
        labelled('developer-uuid-version', 'Version', selectNode('developer-uuid-version', [['4', 'v4 · random'], ['7', 'v7 · time-ordered'], ['5', 'v5 · from a name']])),
        labelled('developer-uuid-count', 'How many', el('input', { id: 'developer-uuid-count', type: 'number', min: '1', max: String(LIMITS.uuidBatch), value: '25', className: 'mt-1 w-full rounded-lg border ok-dev-control-line px-3 py-2 text-sm' }))),
      // The v5 fields keep their slot when hidden, so Generate and the dock do not move when Version changes (UX-12).
      el('div', { id: 'developer-uuid-v5', className: 'grid gap-4 md:grid-cols-2' },
        labelled('developer-uuid-namespace', 'Namespace', selectNode('developer-uuid-namespace', [['dns', 'DNS'], ['url', 'URL'], ['oid', 'OID'], ['x500', 'X.500'], ['custom', 'Custom UUID…']])),
        labelled('developer-uuid-name', 'Name', el('input', { id: 'developer-uuid-name', type: 'text', maxlength: '1024', className: 'mt-1 w-full rounded-lg border ok-dev-control-line px-3 py-2 text-sm' }))),
      el('div', { id: 'developer-uuid-custom-wrap', className: 'ok-dev-invisible' }, labelled('developer-uuid-custom', 'Custom namespace UUID', el('input', { id: 'developer-uuid-custom', type: 'text', className: 'mt-1 w-full rounded-lg border ok-dev-control-line px-3 py-2 font-mono text-sm' }))),
      el('div', { className: 'flex items-start justify-between gap-2' },
        el('p', { id: 'developer-uuid-hint', className: 'hint ok-dev-muted text-xs', text: '1 to 1,000 at a time. v7 sorts by creation time and includes it, so do not use v7 where the creation time should stay private.' }),
        el('button', { type: 'button', id: 'developer-uuid-clear', className: 'ok-text-link', text: 'Clear' })),
      el('details', { id: 'developer-uuid-details', className: 'ok-dev-details' }, el('summary', { text: 'Letters and format' }),
        el('div', { className: 'grid gap-4 md:grid-cols-2' },
          labelled('developer-uuid-letters', 'Letters', selectNode('developer-uuid-letters', [['lower', 'lowercase'], ['upper', 'UPPERCASE']])),
          labelled('developer-uuid-style', 'Format', selectNode('developer-uuid-style', [['canonical', 'Standard'], ['braces', '{braces}'], ['urn', 'urn:uuid:'], ['compact', 'No hyphens']])))),
      el('footer', { className: 'ok-action-dock', 'aria-label': 'UUID actions' },
        el('p', { id: 'developer-uuid-status', role: 'status', 'aria-live': 'polite', className: 'ok-action-dock__status' }),
        el('div', { className: 'ok-action-dock__controls flex flex-wrap gap-2' },
          el('button', { type: 'button', id: 'developer-uuid-generate', className: 'rounded-xl  px-4 py-2.5 text-sm font-semibold  btn btn-primary', text: 'Generate' }),
          el('button', { type: 'button', id: 'developer-uuid-copy', disabled: true, className: 'rounded-xl border ok-dev-control-line px-4 py-2.5 text-sm font-semibold ok-dev-text btn btn-ghost', text: 'Copy all' }),
          el('select', { id: 'developer-uuid-format', 'aria-label': 'Download format', className: 'rounded-lg border ok-dev-control-line px-2 py-2 text-sm' },
            el('option', { value: 'txt', text: '.txt' }), el('option', { value: 'csv', text: '.csv' })),
          el('button', { type: 'button', id: 'developer-uuid-download', disabled: true, className: 'rounded-xl border ok-dev-control-line px-4 py-2.5 text-sm font-semibold ok-dev-text btn btn-ghost', text: 'Download' }))),
      el('ol', { id: 'developer-uuid-list', className: 'max-h-96 overflow-auto rounded-xl border ok-dev-line ok-dev-surface-muted p-3 font-mono text-sm space-y-1' }));
    root.append(section);
    byId('developer-uuid-version').addEventListener('change', syncUuidFields);
    byId('developer-uuid-namespace').addEventListener('change', syncUuidFields);
    byId('developer-uuid-generate').addEventListener('click', runUuid);
    byId('developer-uuid-copy').addEventListener('click', () => copyText(uuidState.uuids.join('\n'), byId('developer-uuid-status')));
    byId('developer-uuid-download').addEventListener('click', downloadUuids);
    byId('developer-uuid-clear').addEventListener('click', clearUuids);
    byId('developer-uuid-version').value = '7';
    syncUuidFields();
  }

  function clearUuids() {
    setUuidList([]);
    setStatus(byId('developer-uuid-status'), '');
  }

  function downloadUuids() {
    if (uuidState.uuids.length === 0) return;
    if (byId('developer-uuid-format').value === 'csv') saveBlob(uuidExport(uuidState.uuids, 'csv'), 'text/csv;charset=utf-8', 'officekit-uuids.csv');
    else saveBlob(uuidExport(uuidState.uuids, 'txt'), 'text/plain;charset=utf-8', 'officekit-uuids.txt');
  }

  function syncUuidFields() {
    const isV5 = byId('developer-uuid-version').value === '5';
    byId('developer-uuid-v5').classList.toggle('ok-dev-invisible', !isV5);
    // The Custom UUID slot keeps its space (visibility, not hidden), so choosing it does not move Generate or the dock (UX-12).
    byId('developer-uuid-custom-wrap').classList.toggle('ok-dev-invisible', !(isV5 && byId('developer-uuid-namespace').value === 'custom'));
    byId('developer-uuid-hint').textContent = isV5
      ? 'The same namespace and name always give the same UUID, so “How many” is fixed at 1.'
      : '1 to 1,000 at a time. v7 sorts by creation time and includes it, so do not use v7 where the creation time should stay private.';
    // v5 is one name per UUID, so How many is fixed at 1 and disabled (UX-11).
    // Leaving v5 restores the count the user had before it (UX-19); a re-sync while still on v5 keeps that remembered count.
    const count = byId('developer-uuid-count');
    if (isV5) {
      if (!count.disabled) uuidState.countBeforeV5 = count.value;
      count.value = '1';
    } else if (uuidState.countBeforeV5 !== null) {
      count.value = uuidState.countBeforeV5;
      uuidState.countBeforeV5 = null;
    }
    count.disabled = isV5;
  }

  function setUuidList(uuids) {
    uuidState.uuids = uuids;
    const list = byId('developer-uuid-list');
    list.replaceChildren(...uuids.map(uuid => el('li', { text: uuid })));
    const hasItems = uuids.length > 0;
    byId('developer-uuid-copy').disabled = !hasItems;
    byId('developer-uuid-download').disabled = !hasItems;
  }

  async function runUuid() {
    const status = byId('developer-uuid-status');
    const version = Number(byId('developer-uuid-version').value);
    setUuidList([]);
    try {
      const count = Number(byId('developer-uuid-count').value);
      const namespaceChoice = byId('developer-uuid-namespace').value;
      const request = uuidRequest({
        version,
        count: Number.isInteger(count) ? count : NaN,
        namespace: namespaceChoice === 'custom' ? byId('developer-uuid-custom').value : namespaceChoice,
        name: byId('developer-uuid-name').value,
        letters: byId('developer-uuid-letters').value,
        style: byId('developer-uuid-style').value,
      });
      const data = parseUuidResponse(await postJson(request.path, request.body, MESSAGES.uuid));
      setUuidList(data.uuids);
      setStatus(status, `Generated ${data.uuids.length} ${data.uuids.length === 1 ? 'UUID' : 'UUIDs'} on this computer.`);
    } catch (error) {
      setStatus(status, error.message, true);
    }
  }

  // ---- QR panel -----------------------------------------------------------

  const qrState = { url: null, format: null, data: null };

  function buildQr(root) {
    const section = el('section', { id: 'developer-qr-panel', 'aria-label': 'QR code generator', className: 'ok-dev-panel p-6 space-y-4' },
      el('h2', { className: 'ok-dev-title font-bold ok-dev-text', text: 'QR code generator' }),
      el('div', { className: 'flex items-start justify-between gap-2' },
        el('p', { className: 'text-sm ok-dev-muted', text: 'Create a QR code from text or a link on this device. Links are not opened or checked.' }),
        el('button', { type: 'button', id: 'developer-qr-clear', className: 'ok-text-link', text: 'Clear' })),
      labelled('developer-qr-payload', 'Text or link', el('textarea', { id: 'developer-qr-payload', rows: 4, maxlength: '2953', spellcheck: 'false', className: 'mt-1 w-full rounded-xl border ok-dev-control-line ok-dev-surface p-3 font-mono text-sm' })),
      el('div', { className: 'grid gap-4 md:grid-cols-3' },
        labelled('developer-qr-ecc', 'Error correction', selectNode('developer-qr-ecc', [['L', 'Low (7%)'], ['M', 'Medium (15%)'], ['Q', 'Quartile (25%)'], ['H', 'High (30%)']])),
        labelled('developer-qr-size', 'Size', selectNode('developer-qr-size', [['256', '256 px'], ['512', '512 px'], ['1024', '1024 px'], ['2048', '2048 px']])),
        labelled('developer-qr-format', 'Download as', selectNode('developer-qr-format', [['png', 'PNG image'], ['svg', 'SVG vector']]))),
      el('div', { id: 'developer-qr-capacity', className: 'text-sm ok-dev-muted' },
        el('progress', { id: 'developer-qr-meter', max: String(QR_CAPACITY.M), value: '0', className: 'w-full' }),
        el('p', { id: 'developer-qr-capacity-text', className: 'mt-1 text-xs', text: '0 of 2,331 bytes at Medium error correction.' })),
      el('footer', { className: 'ok-action-dock', 'aria-label': 'QR actions' },
        el('p', { id: 'developer-qr-status', role: 'status', 'aria-live': 'polite', className: 'ok-action-dock__status' }),
        el('div', { className: 'ok-action-dock__controls flex flex-wrap gap-2' },
          el('button', { type: 'button', id: 'developer-qr-generate', className: 'rounded-xl  px-4 py-2.5 text-sm font-semibold  btn btn-primary', text: 'Create QR code' }),
          el('button', { type: 'button', id: 'developer-qr-copy', disabled: true, className: 'rounded-xl border ok-dev-control-line px-4 py-2.5 text-sm font-semibold ok-dev-text btn btn-ghost', text: 'Copy image' }),
          el('button', { type: 'button', id: 'developer-qr-download', disabled: true, className: 'rounded-xl border ok-dev-control-line px-4 py-2.5 text-sm font-semibold ok-dev-text btn btn-ghost', text: 'Download' }))),
      el('div', { id: 'developer-qr-preview', className: 'flex min-h-40 items-center justify-center rounded-xl border border-dashed ok-dev-control-line ok-dev-surface p-4' },
        el('p', { className: 'text-sm ok-dev-muted', text: 'Generate a code to preview it here.' })));
    root.append(section);
    byId('developer-qr-payload').addEventListener('input', updateQrCapacity);
    byId('developer-qr-ecc').addEventListener('change', updateQrCapacity);
    byId('developer-qr-generate').addEventListener('click', runQr);
    byId('developer-qr-download').addEventListener('click', downloadQr);
    byId('developer-qr-copy').addEventListener('click', copyQrImage);
    byId('developer-qr-clear').addEventListener('click', clearQr);
  }

  function updateQrCapacity() {
    const ecc = byId('developer-qr-ecc').value;
    const { used, limit } = qrCapacity(byId('developer-qr-payload').value, ecc);
    const meter = byId('developer-qr-meter');
    meter.max = limit;
    meter.value = Math.min(used, limit);
    byId('developer-qr-capacity-text').textContent = `${used.toLocaleString('en-US')} of ${limit.toLocaleString('en-US')} bytes at ${{ L: 'Low', M: 'Medium', Q: 'Quartile', H: 'High' }[ecc]} error correction.`;
  }

  function clearQr() {
    byId('developer-qr-copy').disabled = true;
    if (qrState.url) win.URL.revokeObjectURL(qrState.url);
    qrState.url = null;
    qrState.format = null;
    byId('developer-qr-preview').replaceChildren(el('p', { className: 'text-sm ok-dev-muted', text: 'Generate a code to preview it here.' }));
    byId('developer-qr-download').disabled = true;
    setStatus(byId('developer-qr-status'), '');
  }

  function qrPreviewNode(data) {
    const alt = 'QR code for the text you entered';
    if (data.format === 'png') return el('img', { src: `data:image/png;base64,${data.data}`, alt, width: String(data.size_px), height: String(data.size_px), className: 'max-w-full h-auto' });
    if (qrState.url) win.URL.revokeObjectURL(qrState.url);
    qrState.url = win.URL.createObjectURL(new win.Blob([data.data], { type: 'image/svg+xml' }));
    return el('img', { src: qrState.url, alt, className: 'max-w-full h-auto' });
  }

  async function runQr() {
    const status = byId('developer-qr-status');
    byId('developer-qr-download').disabled = true;
    byId('developer-qr-copy').disabled = true;
    try {
      const request = qrRequest({
        payload: byId('developer-qr-payload').value,
        errorCorrection: byId('developer-qr-ecc').value,
        sizePx: Number(byId('developer-qr-size').value),
        format: byId('developer-qr-format').value,
      });
      const data = parseQrResponse(await postJson(request.path, request.body, MESSAGES.qr));
      qrState.format = data.format;
      qrState.data = data.data;
      byId('developer-qr-preview').replaceChildren(qrPreviewNode(data));
      byId('developer-qr-download').disabled = false;
      // Copy image puts the PNG on the clipboard; an SVG cannot be copied as an image, so its slot stays disabled.
      byId('developer-qr-copy').disabled = data.format !== 'png';
      setStatus(status, `Generated locally as ${data.format.toUpperCase()}. Nothing was uploaded.`);
    } catch (error) {
      setStatus(status, error.message, true);
    }
  }

  async function copyQrImage() {
    const status = byId('developer-qr-status');
    if (qrState.format !== 'png') return;
    try {
      if (!win.navigator?.clipboard?.write || typeof win.ClipboardItem !== 'function') throw new Error('Clipboard access is unavailable.');
      const bytes = Uint8Array.from(win.atob(qrState.data), char => char.charCodeAt(0));
      await win.navigator.clipboard.write([new win.ClipboardItem({ 'image/png': new win.Blob([bytes], { type: 'image/png' }) })]);
      setStatus(status, 'Copied the QR image. Nothing was saved.');
      toast('Copied the QR image.', 'success');
    } catch {
      setStatus(status, MESSAGES.copyDenied, true);
      toast(MESSAGES.copyDenied, 'error');
    }
  }

  function downloadQr() {
    if (!qrState.format) return;
    if (qrState.format === 'png') {
      const bytes = Uint8Array.from(win.atob(qrState.data), char => char.charCodeAt(0));
      saveBlob(bytes, 'image/png', 'officekit-qr.png');
    } else {
      saveBlob(qrState.data, 'image/svg+xml', 'officekit-qr.svg');
    }
  }

  // ---- views and public surface -----------------------------------------

  const builders = { compare: buildCompare, uuid: buildUuid, qr: buildQr };
  const built = new Set();
  const viewSection = { 'compare-json': 'compare', 'compare-text': 'compare', uuid: 'uuid', qr: 'qr' };

  function openView(view) {
    const key = viewSection[view];
    if (!key) return;
    const root = byId('tab-developer');
    if (!root) return;
    if (!built.has(key)) {
      builders[key](root);
      built.add(key);
    }
    for (const name of Object.keys(builders)) {
      const section = byId(`developer-${name}-panel`);
      if (section) section.hidden = name !== key;
    }
    if (key === 'compare') setCompareMode(view === 'compare-text' ? 'text' : 'json');
  }

  win.OfficeKitDeveloperSlice = Object.freeze({
    openView,
    syncOperation,
    clear: clearSlice,
    clearResult: clearSliceResult,
    offersDownload,
    handles: operation => SLICE_OPERATIONS.has(operation),
    inputFor,
    run: (operation, input) => runSliceOperation(operation, input),
    // Pure helpers, exported for the Node unit tests.
    jsonDiffRequest,
    parseJsonDiffResponse,
    textDiffRequest,
    parseTextDiffResponse,
    textCaseRequest,
    textAnalysisRequest,
    timestampRequest,
    uuidRequest,
    parseUuidResponse,
    qrRequest,
    parseQrResponse,
    qrCapacity,
    uuidExport,
    analysisLines,
    timestampLines,
    jsonChangeNodes,
    textRowNodes,
    spanNodes,
    layoutFor,
    el,
    LIMITS,
    QR_CAPACITY,
    MESSAGES,
  });
})(window);

// ---- Live developer views: pure helpers (approved mock developer-tools, 2026-12-04) ----------------
// JSON analysis and formatting, URL encoding, JWT decoding, data-format detection and network wording.
// No DOM access here, so tests/developer-live-ui.test.mjs can call every helper directly.
(function developerLiveCore(win) {
  'use strict';

  const LIVE_DEBOUNCE_MS = 150;
  const MAX_TEXT_BYTES = 1048576;
  const MAX_JSON_DEPTH = 128;
  const MAX_JSON_NODES = 100000;
  const HIGHLIGHT_LIMIT_CHARS = 200000;
  const PREVIEW_LIMIT_CHARS = 200000;
  const PREVIEW_ROWS = 200;
  const TIME_CLAIMS = Object.freeze(['exp', 'nbf', 'iat', 'auth_time', 'updated_at']);

  const utf8Bytes = text => new TextEncoder().encode(text).length;

  function lineColumn(text, offset) {
    let line = 1;
    let lineStart = 0;
    for (let index = 0; index < offset && index < text.length; index += 1) {
      if (text.charCodeAt(index) === 10) { line += 1; lineStart = index + 1; }
    }
    return { line, column: offset - lineStart + 1 };
  }

  // ---- JSON: a strict parser that keeps key order and number text, with plain-language errors ----

  class JsonProblem extends Error {
    constructor(kind, offset, detail = {}) {
      super(kind);
      this.kind = kind;
      this.offset = offset;
      this.detail = detail;
    }
  }

  const ERROR_TEXT = Object.freeze({
    trailing_comma: d => [`trailing comma`, `JSON doesn't allow a comma before a closing ${d.closer === ']' ? 'bracket' : 'brace'}.`],
    single_quotes: () => ['single quotes', 'JSON strings and keys need double quotes.'],
    unquoted_key: d => [`unquoted key${d.word ? ` ${d.word}` : ''}`, 'JSON keys must be in double quotes.'],
    missing_comma: () => ['missing comma', 'Put a comma between two items.'],
    missing_colon: () => ['missing colon', 'A key needs a colon before its value.'],
    unexpected_end: () => ['the text ends too early', 'Something is not closed. Check for a missing }, ] or ".'],
    unexpected: d => [`unexpected ${d.char ? `"${d.char}"` : 'character'}`, 'This character cannot appear here in JSON.'],
    comment: () => ['comment', "JSON doesn't allow comments. Remove the // or /* */ text."],
    bad_string: () => ['line break or control character in a string', 'Write line breaks as \\n inside a string.'],
    bad_escape: () => ['invalid escape', 'Only \\" \\\\ \\/ \\b \\f \\n \\r \\t and \\uXXXX are allowed in a string.'],
    bad_number: () => ['invalid number', 'Numbers cannot have leading zeros, a trailing dot, or NaN and Infinity.'],
    bad_word: d => [`"${d.word}" is not a JSON value`, 'Use true, false, null, a number, or a string in double quotes.'],
    duplicate_key: d => [`key "${d.key}" appears twice`, 'Each key may appear only once in an object.'],
    trailing_text: () => ['extra text after the JSON', 'Only one JSON value is allowed. Wrap several values in [ ].'],
    too_deep: () => ['nested too deeply', `More than ${MAX_JSON_DEPTH} levels of nesting are not supported.`],
    too_many_nodes: () => ['too many values', `More than ${MAX_JSON_NODES.toLocaleString('en-US')} values are not supported.`],
  });

  const FIXES = Object.freeze({ trailing_comma: 'Remove it', single_quotes: 'Use double quotes', unquoted_key: 'Quote the keys' });

  function parseJson(text) {
    let index = 0;
    let nodes = 0;
    const length = text.length;
    const ws = () => {
      while (index < length) {
        const code = text.charCodeAt(index);
        if (code === 32 || code === 9 || code === 10 || code === 13) index += 1;
        else if (code === 47 && (text[index + 1] === '/' || text[index + 1] === '*')) throw new JsonProblem('comment', index);
        else break;
      }
    };
    const count = () => { nodes += 1; if (nodes > MAX_JSON_NODES) throw new JsonProblem('too_many_nodes', index); };
    const readString = () => {
      const start = index;
      index += 1;
      while (index < length) {
        const char = text[index];
        if (char === '"') { index += 1; return text.slice(start, index); }
        if (char === '\\') {
          const next = text[index + 1];
          if (next === 'u') {
            if (!/^[0-9a-fA-F]{4}$/.test(text.slice(index + 2, index + 6))) throw new JsonProblem('bad_escape', index);
            index += 6;
            continue;
          }
          if (next === undefined) throw new JsonProblem('unexpected_end', length);
          if (!'"\\/bfnrt'.includes(next)) throw new JsonProblem('bad_escape', index);
          index += 2;
          continue;
        }
        if (text.charCodeAt(index) < 32) throw new JsonProblem('bad_string', index);
        index += 1;
      }
      throw new JsonProblem('unexpected_end', length);
    };
    const readWord = () => {
      const start = index;
      while (index < length && /[A-Za-z0-9_$+\-.]/.test(text[index])) index += 1;
      return text.slice(start, index) || text[start];
    };
    const readNumber = () => {
      const start = index;
      const match = /^-?(?:0|[1-9]\d*)(?:\.\d+)?(?:[eE][+-]?\d+)?/.exec(text.slice(index, index + 400));
      if (!match) {
        const word = readWord();
        throw new JsonProblem(/^-?(?:NaN|Infinity)$/.test(word) ? 'bad_number' : 'bad_number', start, { word });
      }
      index += match[0].length;
      if (index < length && /[0-9.A-Za-z_]/.test(text[index])) throw new JsonProblem('bad_number', start);
      return match[0];
    };
    const value = depth => {
      ws();
      if (index >= length) throw new JsonProblem('unexpected_end', length);
      const char = text[index];
      count();
      if ((char === '{' || char === '[') && depth >= MAX_JSON_DEPTH) throw new JsonProblem('too_deep', index);
      if (char === '{') return object(depth + 1);
      if (char === '[') return array(depth + 1);
      if (char === '"') return { type: 'string', raw: readString() };
      if (char === "'") throw new JsonProblem('single_quotes', index);
      if (char === '-' || (char >= '0' && char <= '9')) return { type: 'number', raw: readNumber() };
      const start = index;
      const word = readWord();
      if (word === 'true' || word === 'false') return { type: 'boolean', raw: word };
      if (word === 'null') return { type: 'null', raw: word };
      if (/^(?:NaN|Infinity)$/.test(word)) throw new JsonProblem('bad_number', start, { word });
      if (/^[A-Za-z_$][\w$]*$/.test(word)) throw new JsonProblem('bad_word', start, { word });
      throw new JsonProblem('unexpected', start, { char: text[start] });
    };
    const object = depth => {
      const open = index;
      index += 1;
      const entries = [];
      const seen = new Set();
      ws();
      if (text[index] === '}') { index += 1; return { type: 'object', entries }; }
      for (;;) {
        ws();
        if (index >= length) throw new JsonProblem('unexpected_end', length, { open });
        const char = text[index];
        if (char === "'") throw new JsonProblem('single_quotes', index);
        if (char === '}' && entries.length) throw new JsonProblem('trailing_comma', index - 1, { closer: '}' });
        if (char !== '"') {
          if (/[A-Za-z_$]/.test(char)) {
            const start = index;
            const word = readWord();
            throw new JsonProblem('unquoted_key', start, { word });
          }
          throw new JsonProblem('unexpected', index, { char });
        }
        const keyStart = index;
        const key = readString();
        let decoded;
        try { decoded = JSON.parse(key); } catch { decoded = key; }
        if (seen.has(decoded)) throw new JsonProblem('duplicate_key', keyStart, { key: decoded.length > 40 ? `${decoded.slice(0, 40)}…` : decoded });
        seen.add(decoded);
        ws();
        if (text[index] !== ':') throw new JsonProblem(index >= length ? 'unexpected_end' : 'missing_colon', index);
        index += 1;
        entries.push({ key, value: value(depth) });
        ws();
        if (text[index] === ',') {
          const comma = index;
          index += 1;
          ws();
          if (text[index] === '}') throw new JsonProblem('trailing_comma', comma, { closer: '}' });
          continue;
        }
        if (text[index] === '}') { index += 1; return { type: 'object', entries }; }
        if (index >= length) throw new JsonProblem('unexpected_end', length);
        throw new JsonProblem(text[index] === '"' ? 'missing_comma' : 'unexpected', index, { char: text[index] });
      }
    };
    const array = depth => {
      index += 1;
      const items = [];
      ws();
      if (text[index] === ']') { index += 1; return { type: 'array', items }; }
      for (;;) {
        items.push(value(depth));
        ws();
        if (text[index] === ',') {
          const comma = index;
          index += 1;
          ws();
          if (text[index] === ']') throw new JsonProblem('trailing_comma', comma, { closer: ']' });
          continue;
        }
        if (text[index] === ']') { index += 1; return { type: 'array', items }; }
        if (index >= length) throw new JsonProblem('unexpected_end', length);
        throw new JsonProblem(/["{[0-9tfn-]/.test(text[index]) ? 'missing_comma' : 'unexpected', index, { char: text[index] });
      }
    };
    const root = value(0);
    ws();
    if (index < length) throw new JsonProblem('trailing_text', index);
    return { root, nodes };
  }

  /** Validates JSON text. Returns { ok: true, root } or { ok: false, error: { kind, line, column, title, explain, fix, fixLabel } }. */
  function analyzeJson(text) {
    if (typeof text !== 'string') return { ok: false, error: describeJsonError(new JsonProblem('unexpected_end', 0), '') };
    try {
      const { root, nodes } = parseJson(text);
      return { ok: true, root, nodes };
    } catch (problem) {
      if (!(problem instanceof JsonProblem)) throw problem;
      return { ok: false, error: describeJsonError(problem, text) };
    }
  }

  function describeJsonError(problem, text) {
    const offset = Math.max(0, Math.min(problem.offset, text.length));
    const { line, column } = lineColumn(text, offset);
    const [title, explain] = (ERROR_TEXT[problem.kind] || ERROR_TEXT.unexpected)(problem.detail || {});
    const fix = FIXES[problem.kind] ? problem.kind : null;
    return { kind: problem.kind, offset, line, column, title, explain, fix, fixLabel: fix ? FIXES[fix] : null };
  }

  function formatJsonNode(root, { indent = '  ', minify = false } = {}) {
    const out = [];
    const nl = minify ? '' : '\n';
    const colon = minify ? ':' : ': ';
    // An explicit stack keeps 128-level documents off the call stack.
    const stack = [{ node: root, depth: 0, phase: 0 }];
    while (stack.length) {
      const frame = stack[stack.length - 1];
      const { node, depth } = frame;
      const pad = minify ? '' : indent.repeat(depth);
      const childPad = minify ? '' : indent.repeat(depth + 1);
      if (node.type === 'object' || node.type === 'array') {
        const list = node.type === 'object' ? node.entries : node.items;
        const [open, close] = node.type === 'object' ? ['{', '}'] : ['[', ']'];
        if (frame.phase === 0) {
          if (!list.length) { out.push(open + close); stack.pop(); continue; }
          out.push(open);
        }
        if (frame.phase < list.length) {
          const item = list[frame.phase];
          out.push(`${frame.phase ? ',' : ''}${nl}${childPad}`);
          if (node.type === 'object') out.push(item.key + colon);
          frame.phase += 1;
          stack.push({ node: node.type === 'object' ? item.value : item, depth: depth + 1, phase: 0 });
          continue;
        }
        out.push(`${nl}${pad}${close}`);
        stack.pop();
        continue;
      }
      out.push(node.raw);
      stack.pop();
    }
    return out.join('');
  }

  /** Formats valid JSON text, keeping key order and the exact number text. Throws on invalid JSON. */
  function formatJson(text, { indent = 2, minify = false } = {}) {
    const result = analyzeJson(text);
    if (!result.ok) throw Object.assign(new Error(result.error.title), { jsonError: result.error });
    const unit = indent === 'tab' ? '\t' : ' '.repeat(Math.max(0, Math.min(8, Number(indent) || 2)));
    return formatJsonNode(result.root, { indent: unit, minify });
  }

  // A forgiving tokenizer used only by the one-click fixes: strings (either quote), punctuation, words, whitespace.
  function lenientTokens(text) {
    const tokens = [];
    let index = 0;
    while (index < text.length) {
      const char = text[index];
      if (/\s/.test(char)) {
        const start = index;
        while (index < text.length && /\s/.test(text[index])) index += 1;
        tokens.push({ type: 'ws', text: text.slice(start, index) });
      } else if (char === '"' || char === "'") {
        const start = index;
        index += 1;
        while (index < text.length && text[index] !== char) index += text[index] === '\\' ? 2 : 1;
        index = Math.min(text.length, index + 1);
        tokens.push({ type: 'str', quote: char, text: text.slice(start, index) });
      } else if ('{}[],:'.includes(char)) {
        tokens.push({ type: 'punct', text: char });
        index += 1;
      } else {
        const start = index;
        while (index < text.length && !/[\s{}[\],:"']/.test(text[index])) index += 1;
        if (index === start) index += 1;
        tokens.push({ type: 'word', text: text.slice(start, index) });
      }
    }
    return tokens;
  }

  function singleToDouble(literal) {
    const inner = literal.slice(1, literal.endsWith("'") && literal.length > 1 ? -1 : undefined);
    let out = '';
    for (let index = 0; index < inner.length; index += 1) {
      const char = inner[index];
      if (char === '\\' && inner[index + 1] === "'") { out += "'"; index += 1; }
      else if (char === '\\') { out += char + (inner[index + 1] ?? ''); index += 1; }
      else if (char === '"') out += '\\"';
      else out += char;
    }
    return `"${out}"`;
  }

  /** Applies one safe fix everywhere it applies: trailing_comma, single_quotes or unquoted_key. */
  function fixJson(text, kind) {
    const tokens = lenientTokens(text);
    const nextSolid = from => { for (let i = from + 1; i < tokens.length; i += 1) if (tokens[i].type !== 'ws') return tokens[i]; return null; };
    const prevSolid = from => { for (let i = from - 1; i >= 0; i -= 1) if (tokens[i].type !== 'ws') return tokens[i]; return null; };
    return tokens.map((token, index) => {
      if (kind === 'trailing_comma' && token.type === 'punct' && token.text === ',') {
        const next = nextSolid(index);
        return next && next.type === 'punct' && (next.text === '}' || next.text === ']') ? '' : token.text;
      }
      if (kind === 'single_quotes' && token.type === 'str' && token.quote === "'") return singleToDouble(token.text);
      if (kind === 'unquoted_key' && token.type === 'word' && /^[A-Za-z_$][\w$-]*$/.test(token.text)) {
        const prev = prevSolid(index);
        const next = nextSolid(index);
        if (prev && prev.type === 'punct' && (prev.text === '{' || prev.text === ',') && next && next.type === 'punct' && next.text === ':') return `"${token.text}"`;
      }
      return token.text;
    }).join('');
  }

  /** Splits formatted JSON into [text, class] pieces for colouring: k key, s string, n number, p true/false/null. */
  function highlightJson(text) {
    if (text.length > HIGHLIGHT_LIMIT_CHARS) return [[text, '']];
    const pieces = [];
    const pattern = /("(?:[^"\\]|\\.)*")(\s*:)?|(-?\d+(?:\.\d+)?(?:[eE][+-]?\d+)?)|\b(true|false|null)\b/g;
    let last = 0;
    for (let match = pattern.exec(text); match; match = pattern.exec(text)) {
      if (match.index > last) pieces.push([text.slice(last, match.index), '']);
      if (match[1]) {
        pieces.push([match[1], match[2] ? 'k' : 's']);
        if (match[2]) pieces.push([match[2], '']);
      } else if (match[3]) pieces.push([match[3], 'n']);
      else pieces.push([match[4], 'p']);
      last = pattern.lastIndex;
    }
    if (last < text.length) pieces.push([text.slice(last), '']);
    return pieces;
  }

  /** JSON when the text starts like a JSON document or parses as JSON; otherwise YAML. */
  function detectStructured(text) {
    const trimmed = text.trimStart();
    if (!trimmed) return 'empty';
    if (/^[{[]/.test(trimmed)) return 'json';
    return analyzeJson(text).ok ? 'json' : 'yaml';
  }

  function lineNumbers(text, errorLine = 0) {
    const count = Math.max(1, (text.match(/\n/g) || []).length + 1);
    const lines = [];
    for (let line = 1; line <= Math.min(count, 100000); line += 1) lines.push(line === errorLine ? [`${line}`, 'mark'] : [`${line}`, '']);
    return lines;
  }

  // ---- URL ----

  function validUnicode(text) {
    for (let index = 0; index < text.length; index += 1) {
      const code = text.charCodeAt(index);
      if (code >= 0xD800 && code <= 0xDBFF) {
        const next = text.charCodeAt(index + 1);
        if (!(next >= 0xDC00 && next <= 0xDFFF)) return false;
        index += 1;
      } else if (code >= 0xDC00 && code <= 0xDFFF) return false;
    }
    return true;
  }

  function urlLimit(text) {
    if (typeof text !== 'string') throw new Error('Enter text.');
    if (text.length > MAX_TEXT_BYTES || utf8Bytes(text) > MAX_TEXT_BYTES) throw new Error('Text must not exceed 1 MiB.');
  }

  /** Encodes like the API did (Python quote with safe=""), or keeps URL structure in "url" mode. */
  function urlEncode(text, mode = 'component') {
    urlLimit(text);
    if (!validUnicode(text)) throw new Error('Text must contain valid Unicode.');
    if (mode === 'url') return encodeURI(text);
    return encodeURIComponent(text).replace(/[!'()*]/g, char => `%${char.charCodeAt(0).toString(16).toUpperCase()}`);
  }

  function urlDecode(text, mode = 'component') {
    urlLimit(text);
    const bad = /%(?![0-9A-Fa-f]{2})/.exec(text);
    if (bad) {
      const sample = text.slice(bad.index, bad.index + 3);
      throw new Error(`"${sample}" at character ${bad.index + 1} is not a valid escape. A % must be followed by two hex digits.`);
    }
    try { return mode === 'url' ? decodeURI(text) : decodeURIComponent(text); }
    catch { throw new Error("These escapes don't spell valid UTF-8 text. Check the %XX bytes."); }
  }

  /** Rows for the Parts table: scheme, host and path of a full URL, then each query parameter. */
  function urlParts(text) {
    if (typeof text !== 'string' || !text.trim() || text.length > 65536) return null;
    const trimmed = text.trim();
    const rows = [];
    let query = '';
    let full = false;
    if (/^[a-z][a-z0-9+.-]*:\/\//i.test(trimmed)) {
      let parsed;
      try { parsed = new URL(trimmed); } catch { return null; }
      full = true;
      rows.push(['Scheme', parsed.protocol.replace(/:$/, '')], ['Host', parsed.host]);
      if (parsed.pathname && parsed.pathname !== '/') rows.push(['Path', safeDecode(parsed.pathname)]);
      query = parsed.search;
      if (parsed.hash) rows.push(['Fragment', safeDecode(parsed.hash.slice(1))]);
    } else if (/^\??[^=&\s]+=/.test(trimmed)) query = trimmed;
    else return null;
    const params = new URLSearchParams(query.replace(/^\?/, ''));
    let count = 0;
    for (const [name, value] of params) {
      if (count >= 100) break;
      rows.push([name, value, 'param']);
      count += 1;
    }
    return rows.length ? { full, rows } : null;
  }

  function safeDecode(text) { try { return decodeURIComponent(text); } catch { return text; } }

  // ---- JWT ----

  function base64UrlBytes(segment, label) {
    if (!segment || segment.length % 4 === 1 || /[^A-Za-z0-9_-]/.test(segment)) throw new Error(`The ${label} is not valid Base64URL.`);
    const padded = segment.replace(/-/g, '+').replace(/_/g, '/') + '='.repeat((4 - (segment.length % 4)) % 4);
    let binary;
    try { binary = win.atob(padded); } catch { throw new Error(`The ${label} is not valid Base64URL.`); }
    const bytes = new Uint8Array(binary.length);
    for (let index = 0; index < binary.length; index += 1) bytes[index] = binary.charCodeAt(index);
    return bytes;
  }

  function jsonSegment(segment, label) {
    let text;
    try { text = new TextDecoder('utf-8', { fatal: true }).decode(base64UrlBytes(segment, label)); }
    catch (error) { throw new Error(error.message.includes('Base64URL') ? error.message : `The ${label} is not UTF-8 text.`); }
    let value;
    try { value = JSON.parse(text); } catch { throw new Error(`The ${label} is not JSON.`); }
    if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error(`The ${label} must be a JSON object.`);
    return value;
  }

  /** Decodes header and payload locally. Accepts a leading "Bearer ". Never checks the signature. */
  function decodeJwt(input) {
    if (typeof input !== 'string') throw new Error('Paste a token.');
    if (utf8Bytes(input) > MAX_TEXT_BYTES) throw new Error('The token must not exceed 1 MiB.');
    const token = input.trim().replace(/^Bearer\s+/i, '');
    const parts = token.split('.');
    if (parts.length !== 3) throw new Error(`A JWT has three parts separated by dots (header.payload.signature); this has ${parts.length}.`);
    const header = jsonSegment(parts[0], 'header');
    const payload = jsonSegment(parts[1], 'payload');
    if (parts[2]) base64UrlBytes(parts[2], 'signature');
    return { token, parts, header, payload };
  }

  function relative(seconds) {
    const total = Math.max(0, Math.round(Math.abs(seconds)));
    if (total < 60) return `${total} s`;
    const minutes = Math.floor(total / 60);
    if (minutes < 60) return `${minutes} min`;
    const hours = Math.floor(minutes / 60);
    if (hours < 48) return `${hours} h${minutes % 60 ? ` ${minutes % 60} min` : ''}`;
    const days = Math.floor(hours / 24);
    return `${days} days${hours % 24 ? ` ${hours % 24} h` : ''}`;
  }

  function readableTime(epochSeconds, nowMs = Date.now()) {
    const date = new Date(epochSeconds * 1000);
    if (!Number.isFinite(date.getTime())) return '';
    const now = new Date(nowMs);
    const time = date.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
    const dayDiff = Math.round((new Date(date.getFullYear(), date.getMonth(), date.getDate()) - new Date(now.getFullYear(), now.getMonth(), now.getDate())) / 86400000);
    if (dayDiff === 0) return `${time} today`;
    if (dayDiff === 1) return `${time} tomorrow`;
    if (dayDiff === -1) return `${time} yesterday`;
    return date.toLocaleString([], { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' });
  }

  const isTime = value => typeof value === 'number' && Number.isFinite(value) && value >= 0 && value < 1e11;

  /** The headline: valid until, expired, not yet valid, or no expiry. */
  function jwtTiming(payload, nowMs = Date.now()) {
    const now = nowMs / 1000;
    if (Object.hasOwn(payload, 'nbf') && isTime(payload.nbf) && payload.nbf > now) {
      return { state: 'not_yet', tone: 'warn', headline: `Not valid yet · valid from ${readableTime(payload.nbf, nowMs)}`, detail: `· starts in ${relative(payload.nbf - now)}` };
    }
    if (!Object.hasOwn(payload, 'exp')) return { state: 'no_exp', tone: 'muted', headline: 'No expiry date', detail: "· this token has no exp claim, so it doesn't expire on its own" };
    if (!isTime(payload.exp)) return { state: 'invalid_exp', tone: 'bad', headline: 'Expiry date is not a valid time', detail: '· exp must be seconds since 1970' };
    if (payload.exp <= now) return { state: 'expired', tone: 'bad', headline: `Expired ${readableTime(payload.exp, nowMs)}`, detail: `· ${relative(now - payload.exp)} ago` };
    return { state: 'valid', tone: 'ok', headline: `Valid until ${readableTime(payload.exp, nowMs)}`, detail: `· expires in ${relative(payload.exp - now)}` };
  }

  /** Claim rows: [name, value text, readable date or ''] for header alg/typ/kid and every payload claim. */
  function jwtRows(decoded, nowMs = Date.now()) {
    const rows = [];
    if (typeof decoded.header.alg === 'string') rows.push(['Algorithm', decoded.header.alg, '']);
    for (const key of ['typ', 'kid']) if (Object.hasOwn(decoded.header, key)) rows.push([`Header ${key}`, JSON.stringify(decoded.header[key]), '']);
    for (const [key, value] of Object.entries(decoded.payload)) {
      const text = JSON.stringify(value);
      rows.push([key, text.length > 400 ? `${text.slice(0, 400)}…` : text, TIME_CLAIMS.includes(key) && isTime(value) ? readableTime(value, nowMs) : '']);
    }
    return rows;
  }

  const JWT_ALGORITHMS = Object.freeze({
    HS256: { kind: 'hmac', hash: 'SHA-256' }, HS384: { kind: 'hmac', hash: 'SHA-384' }, HS512: { kind: 'hmac', hash: 'SHA-512' },
    RS256: { kind: 'rsa', hash: 'SHA-256' }, RS384: { kind: 'rsa', hash: 'SHA-384' }, RS512: { kind: 'rsa', hash: 'SHA-512' },
    PS256: { kind: 'pss', hash: 'SHA-256', salt: 32 }, PS384: { kind: 'pss', hash: 'SHA-384', salt: 48 }, PS512: { kind: 'pss', hash: 'SHA-512', salt: 64 },
    ES256: { kind: 'ec', hash: 'SHA-256', curve: 'P-256' }, ES384: { kind: 'ec', hash: 'SHA-384', curve: 'P-384' },
  });

  function pemBytes(pem) {
    const match = /-----BEGIN PUBLIC KEY-----([\s\S]+?)-----END PUBLIC KEY-----/.exec(pem);
    if (!match) throw new Error('Paste the public key in PEM form (-----BEGIN PUBLIC KEY-----).');
    const binary = win.atob(match[1].replace(/\s+/g, ''));
    const bytes = new Uint8Array(binary.length);
    for (let index = 0; index < binary.length; index += 1) bytes[index] = binary.charCodeAt(index);
    return bytes;
  }

  /** Checks the signature with the Web Crypto API. Returns { ok, message }; the key is used once and not kept. */
  async function verifyJwt(decoded, key, subtle = win.crypto?.subtle) {
    const algorithm = JWT_ALGORITHMS[decoded.header.alg];
    if (!algorithm) return { ok: false, message: `${String(decoded.header.alg || 'This algorithm')} can't be checked here.` };
    if (!subtle) return { ok: false, message: 'Signature checking is not available in this window.' };
    if (typeof key !== 'string' || !key.trim()) return { ok: false, message: 'Enter the secret or public key.' };
    const data = new TextEncoder().encode(`${decoded.parts[0]}.${decoded.parts[1]}`);
    const signature = base64UrlBytes(decoded.parts[2], 'signature');
    try {
      let cryptoKey;
      let params;
      if (algorithm.kind === 'hmac') {
        cryptoKey = await subtle.importKey('raw', new TextEncoder().encode(key), { name: 'HMAC', hash: algorithm.hash }, false, ['verify']);
        params = { name: 'HMAC' };
      } else if (algorithm.kind === 'rsa') {
        cryptoKey = await subtle.importKey('spki', pemBytes(key), { name: 'RSASSA-PKCS1-v1_5', hash: algorithm.hash }, false, ['verify']);
        params = { name: 'RSASSA-PKCS1-v1_5' };
      } else if (algorithm.kind === 'pss') {
        cryptoKey = await subtle.importKey('spki', pemBytes(key), { name: 'RSA-PSS', hash: algorithm.hash }, false, ['verify']);
        params = { name: 'RSA-PSS', saltLength: algorithm.salt };
      } else {
        cryptoKey = await subtle.importKey('spki', pemBytes(key), { name: 'ECDSA', namedCurve: algorithm.curve }, false, ['verify']);
        params = { name: 'ECDSA', hash: algorithm.hash };
      }
      const ok = await subtle.verify(params, cryptoKey, signature, data);
      return ok ? { ok: true, message: `Signature verified with this key (${decoded.header.alg}).` } : { ok: false, message: "Signature doesn't match this key." };
    } catch (error) {
      return { ok: false, message: error?.message?.startsWith('Paste the public key') ? error.message : "This key can't be used for that algorithm." };
    }
  }

  // ---- Data converter ----

  const DATA_TEXT_TARGETS = Object.freeze(['csv', 'tsv', 'json', 'yaml', 'html', 'sql']);

  function detectDataFormat(text) {
    const trimmed = text.trimStart();
    if (!trimmed) return null;
    if (/^[{[]/.test(trimmed)) return 'json';
    const firstLine = trimmed.split(/\r?\n/, 1)[0];
    if (firstLine.includes('\t')) return 'tsv';
    if (/^(?:---\s*$|- |[\w"' -]+:\s)/m.test(trimmed) && !firstLine.includes(',')) return 'yaml';
    return 'csv';
  }

  /** Splits delimited text into rows (RFC 4180 quoting), stopping after maxRows. */
  function parseDelimited(text, delimiter = ',', maxRows = PREVIEW_ROWS) {
    const rows = [];
    let row = [];
    let field = '';
    let quoted = false;
    for (let index = 0; index < text.length; index += 1) {
      const char = text[index];
      if (quoted) {
        if (char === '"' && text[index + 1] === '"') { field += '"'; index += 1; }
        else if (char === '"') quoted = false;
        else field += char;
      } else if (char === '"' && field === '') quoted = true;
      else if (char === delimiter) { row.push(field); field = ''; }
      else if (char === '\n' || char === '\r') {
        if (char === '\r' && text[index + 1] === '\n') index += 1;
        row.push(field); rows.push(row); row = []; field = '';
        if (rows.length >= maxRows) return { rows, truncated: index < text.length - 1 };
      } else field += char;
    }
    if (field !== '' || row.length) { row.push(field); rows.push(row); }
    return { rows, truncated: false };
  }

  // ---- Network ----

  /** Normalises what someone types: "https://example.com/path" becomes example.com. Returns null when invalid. */
  function normalizeHost(input) {
    if (typeof input !== 'string') return null;
    let value = input.trim();
    if (!value) return null;
    if (/^[a-z][a-z0-9+.-]*:\/\//i.test(value)) {
      try { value = new URL(value).hostname; } catch { return null; }
    }
    value = value.replace(/^\[(.*)\]$/, '$1').replace(/\.$/, '');
    if (!value || value.length > 253 || /[\s/?#@]/.test(value)) return null;
    if (value.includes(':')) return /^[0-9a-f:.]+$/i.test(value) ? value : null;
    return /^[A-Za-z0-9_.-]+$/.test(value) ? value.toLowerCase() : null;
  }

  const isIpAddress = value => /^\d{1,3}(?:\.\d{1,3}){3}$/.test(value) || (value.includes(':') && /^[0-9a-f:.]+$/i.test(value));

  /** Why a DNS answer stops the ping, in plain words; null when ping should go ahead. */
  function dnsStopReason(host, outcomes) {
    const values = outcomes.filter(item => item.status === 'fulfilled').map(item => item.value);
    if (!values.length) return `The DNS lookup for ${host} could not be completed. Check your connection, or choose another resolver in Options.`;
    if (values.some(value => value.status === 'nxdomain')) return `${host} doesn't exist. Check the spelling.`;
    if (values.every(value => value.status === 'timed_out')) return `The DNS lookup for ${host} timed out. Check your connection, or choose another resolver in Options.`;
    if (values.every(value => ['resolver_error', 'timed_out'].includes(value.status))) return `The resolver couldn't answer for ${host}. Try again, or choose another resolver in Options.`;
    return null;
  }

  const PING_WORDS = Object.freeze({
    reachable: ['Reachable', 'ok'],
    partial_loss: ['Reachable, with packet loss', 'warn'],
    no_reply: ['No replies', 'bad'],
    timed_out: ['Ping timed out', 'bad'],
    permission_denied: ['macOS did not allow ping', 'bad'],
    incomplete: ['Ping result incomplete', 'muted'],
  });

  function pingSummary(result) {
    const [headline, tone] = PING_WORDS[result.status] || ['Ping could not be completed', 'muted'];
    const parts = [];
    if (Number.isInteger(result.packets_sent)) parts.push(`${result.packets_received} of ${result.packets_sent} replies`, `${result.packet_loss_percent}% loss`);
    const note = result.status === 'no_reply' ? 'The host may be down, or it may block ping while still working.' :
      result.status === 'permission_denied' ? 'Ping needs permission to send network packets on this Mac.' :
      result.status === 'timed_out' ? 'No answer arrived before the timeout. Try a longer timeout in Options.' : '';
    return { headline, tone, detail: parts.join(' · '), note };
  }

  const ms = value => (typeof value === 'number' && Number.isFinite(value) ? `${value < 10 ? value.toFixed(2) : value.toFixed(1)} ms` : '—');

  function reportText({ host, checkedAt, dns, ping, stopReason, resolver }) {
    const lines = [`Network check · ${host}`, `Checked ${checkedAt}`];
    if (ping) {
      const summary = pingSummary(ping);
      lines.push('', `Ping: ${summary.headline}${summary.detail ? ` · ${summary.detail}` : ''}`);
      if (ping.latency_ms) lines.push(`Min ${ms(ping.latency_ms.min)} · Average ${ms(ping.latency_ms.avg)} · Max ${ms(ping.latency_ms.max)} · Jitter ${ms(ping.latency_ms.stddev)}`);
    } else if (stopReason) lines.push('', `Ping skipped: ${stopReason}`);
    if (dns && dns.length) {
      lines.push('', `DNS · ${resolver}`);
      for (const item of dns) {
        if (item.status !== 'fulfilled') { lines.push(`${item.type}: lookup failed`); continue; }
        const records = item.value.records.map(record => (typeof record === 'string' ? record : `${record.preference} ${record.exchange}`));
        lines.push(`${item.value.record_type}: ${records.length ? records.join(', ') : '—'}`);
      }
    }
    return lines.join('\n');
  }

  /** The active connection first, then everything else, from the interfaces response. */
  function macSummary(result) {
    const interfaces = Array.isArray(result?.interfaces) ? result.interfaces : [];
    const active = result?.active || null;
    const activeInterface = active ? interfaces.find(item => item.name === active.interface) : null;
    const v4 = activeInterface?.addresses.find(address => address.family === 'IPv4')?.address || null;
    const v6List = activeInterface?.addresses.filter(address => address.family === 'IPv6').map(address => address.address) || [];
    const v6 = v6List.find(address => !/^fe80:/i.test(address)) || v6List[0] || null;
    const connection = active ? (active.link_type === 'wifi' ? 'Wi-Fi' : active.link_type === 'wired' ? 'Ethernet' : 'Network') : null;
    const rows = [];
    if (v4) rows.push(['IPv4', v4]);
    if (active?.router) rows.push(['Router', active.router]);
    if (active?.dns_servers?.length) rows.push(['DNS servers', active.dns_servers.join(', ')]);
    if (v6) rows.push(['IPv6', v6.replace(/%.*$/, '')]);
    const others = interfaces.filter(item => item.name !== active?.interface && item.name !== 'lo0');
    const inactive = others.filter(item => item.is_up !== true || !item.address_count);
    const names = list => `${list.slice(0, 4).map(item => item.name).join(', ')}${list.length > 4 ? ', …' : ''}`;
    const othersLabel = !others.length ? '' : inactive.length === others.length
      ? `· ${inactive.length} inactive (${names(inactive)})`
      : `· ${others.length} (${inactive.length} inactive)`;
    return { connection, interfaceName: active?.interface || null, rows, others, inactiveCount: inactive.length, othersLabel };
  }

  function macText(summary, interfaces) {
    const lines = [summary.connection ? `Online via ${summary.connection} · ${summary.interfaceName}` : 'No active connection'];
    for (const [label, value] of summary.rows) lines.push(`${label}: ${value}`);
    if (interfaces?.length) {
      lines.push('', 'Interfaces');
      for (const item of interfaces) {
        const state = item.is_up === null ? 'state unknown' : item.is_up ? 'up' : 'inactive';
        const addresses = item.addresses.map(address => address.address).join(', ');
        lines.push(`${item.name} · ${state}${addresses ? ` · ${addresses}` : ''}`);
      }
    }
    return lines.join('\n');
  }

  win.OfficeKitDevLiveCore = Object.freeze({
    LIVE_DEBOUNCE_MS, MAX_TEXT_BYTES, PREVIEW_LIMIT_CHARS, PREVIEW_ROWS, DATA_TEXT_TARGETS,
    analyzeJson, formatJson, fixJson, highlightJson, detectStructured, lineNumbers, lineColumn,
    urlEncode, urlDecode, urlParts, validUnicode,
    decodeJwt, jwtTiming, jwtRows, verifyJwt, readableTime, relative,
    detectDataFormat, parseDelimited,
    normalizeHost, isIpAddress, dnsStopReason, pingSummary, reportText, macSummary, macText, ms,
  });
})(window);

// ---- Live developer views: page logic (JSON & YAML, URL, JWT, Spreadsheet & Data) ------------------
// Results update as you type (150 ms debounce). Copy is the main action. Inputs live only in this page.
(function developerLiveViews(win) {
  'use strict';

  const core = win.OfficeKitDevLiveCore;
  const doc = win.document;
  if (!core || !doc || typeof doc.addEventListener !== 'function' || typeof doc.querySelector !== 'function') return;
  const byId = id => doc.getElementById(id);
  const text = (tag, value, className) => { const node = doc.createElement(tag); node.textContent = value; if (className) node.className = className; return node; };

  function setStatus(node, message, tone = '') {
    if (!node) return;
    node.textContent = message;
    if (tone) node.dataset.devliveTone = tone; else delete node.dataset.devliveTone;
  }

  async function copyText(value, statusNode, label = 'Copied.') {
    try {
      if (typeof win.officekitCopyResultText === 'function') await win.officekitCopyResultText(value);
      else if (win.navigator?.clipboard?.writeText) await win.navigator.clipboard.writeText(value);
      else throw new Error('Clipboard access is unavailable.');
      if (win.officekitOutcome?.toast) win.officekitOutcome.toast(label);
      setStatus(statusNode, label, 'ok');
      return true;
    } catch (error) {
      setStatus(statusNode, error?.message || 'Copy failed. Select the text and copy it yourself.', 'bad');
      return false;
    }
  }

  async function download(blob, name, statusNode) {
    try {
      const outcome = typeof win.officekitDownloadResultBlob === 'function' ? await win.officekitDownloadResultBlob(blob, name) : null;
      if (outcome?.state === 'cancelled') return;
      setStatus(statusNode, outcome?.state === 'saved' ? `Saved ${outcome.name}.` : `Download started: ${name}.`, 'ok');
    } catch (error) {
      setStatus(statusNode, error?.message || 'The file could not be saved.', 'bad');
    }
  }

  function debounce(fn) {
    let timer = null;
    return (...args) => { win.clearTimeout(timer); timer = win.setTimeout(() => fn(...args), core.LIVE_DEBOUNCE_MS); };
  }

  function selectTab(buttons, chosen) {
    for (const button of buttons) {
      const on = button === chosen;
      button.setAttribute('aria-selected', String(on));
      button.tabIndex = on ? 0 : -1;
    }
  }

  async function apiProcess(operation, content) {
    const response = await win.fetch(win.officekitApiUrl('/api/devtools/process'), {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ operation, content }), cache: 'no-store',
    });
    let data = null;
    try { data = await response.json(); } catch { /* reported below */ }
    if (!response.ok) throw Object.assign(new Error(operation === 'yaml_to_json' ? 'Not valid JSON or YAML. Check the indentation and punctuation.' : 'This input could not be converted.'), { inputError: response.status === 422 });
    if (!data || typeof data.result !== 'string') throw new Error('OfficeKit returned an invalid response.');
    return data.result;
  }

  function fillLines(gutter, source, errorLine = 0) {
    gutter.replaceChildren();
    const lines = core.lineNumbers(source, errorLine);
    let chunk = [];
    for (const [number, mark] of lines) {
      if (mark) {
        if (chunk.length) gutter.append(doc.createTextNode(`${chunk.join('\n')}\n`));
        chunk = [];
        gutter.append(text('mark', number));
        gutter.append(doc.createTextNode('\n'));
      } else chunk.push(number);
    }
    if (chunk.length) gutter.append(doc.createTextNode(chunk.join('\n')));
  }

  // ---- JSON & YAML Formatter ----

  const json = { view: 'pretty', output: '', format: 'json', seq: 0, fileName: 'formatted', bound: false };

  function jsonIndent() { const value = byId('devlive-json-indent')?.value; return value === 'tab' ? 'tab' : Number(value) || 2; }

  function renderJsonOutput(output) {
    const out = byId('devlive-json-output');
    out.replaceChildren();
    for (const [piece, className] of json.view === 'yaml' ? [[output, '']] : core.highlightJson(output)) out.append(className ? text('span', piece, className) : doc.createTextNode(piece));
    fillLines(byId('devlive-json-out-gutter'), output);
  }

  function showJsonError(error, source) {
    const box = byId('devlive-json-error');
    box.replaceChildren();
    box.append(text('b', error.line ? `Line ${error.line}, column ${error.column}: ${error.title}` : error.title), text('p', error.explain));
    if (error.fix) {
      const fix = text('button', error.fixLabel, 'ok-text-link');
      fix.type = 'button';
      fix.dataset.jsonFix = error.fix;
      box.append(fix);
    }
    if (error.line) {
      const go = text('button', `Go to line ${error.line}`, 'ok-text-link');
      go.type = 'button';
      go.dataset.jsonGoto = String(error.offset);
      box.append(go);
    }
    box.hidden = false;
    byId('devlive-json-out').hidden = true;
    const band = byId('devlive-json-band');
    if (error.line) {
      band.hidden = false;
      band.style.top = `calc(10px + ${(error.line - 1)} * 12px * 1.6 - ${byId('devlive-json-input').scrollTop}px)`;
      band.dataset.line = String(error.line);
    } else band.hidden = true;
    fillLines(byId('devlive-json-gutter'), source, error.line);
  }

  function clearJsonError(source) {
    byId('devlive-json-error').hidden = true;
    byId('devlive-json-out').hidden = false;
    byId('devlive-json-band').hidden = true;
    fillLines(byId('devlive-json-gutter'), source);
  }

  function setJsonActions(enabled) {
    byId('devlive-json-copy').disabled = !enabled;
    const downloadButton = byId('devlive-json-download');
    downloadButton.disabled = !enabled;
    downloadButton.textContent = json.view === 'yaml' ? 'Download .yaml' : 'Download .json';
  }

  async function runJson() {
    const input = byId('devlive-json-input');
    const source = input.value;
    const seq = ++json.seq;
    const detected = byId('devlive-json-detected');
    const valid = byId('devlive-json-valid');
    const status = byId('devlive-json-status');
    const bytes = new TextEncoder().encode(source).length;
    const size = bytes < 10240 ? `${bytes.toLocaleString()} B` : `${(bytes / 1024).toFixed(1)} KB`;
    json.output = '';
    input.removeAttribute('aria-invalid');
    if (!source.trim()) {
      clearJsonError(source);
      renderJsonOutput('');
      detected.textContent = '';
      valid.textContent = '';
      valid.className = '';
      setStatus(status, '');
      setJsonActions(false);
      return;
    }
    if (bytes > core.MAX_TEXT_BYTES) {
      showJsonError({ title: 'Input is larger than 1 MiB', explain: 'Paste or open a smaller document.' }, source);
      setStatus(status, '✕ Too large', 'bad');
      setJsonActions(false);
      return;
    }
    const kind = core.detectStructured(source);
    json.format = kind;
    try {
      let jsonText = source;
      if (kind === 'yaml') {
        detected.textContent = `YAML detected · ${size}`;
        jsonText = await apiProcess('yaml_to_json', source);
        if (seq !== json.seq) return;
      }
      const analysis = core.analyzeJson(jsonText);
      if (!analysis.ok) {
        if (seq !== json.seq) return;
        detected.textContent = 'JSON · 1 error';
        valid.textContent = '✕ Not valid JSON';
        valid.className = 'ok-devlive-bad';
        input.setAttribute('aria-invalid', 'true');
        showJsonError(analysis.error, source);
        setStatus(status, '✕ 1 error', 'bad');
        setJsonActions(false);
        return;
      }
      if (kind === 'json') detected.textContent = `JSON detected · ${size}`;
      let output;
      if (json.view === 'yaml') output = await apiProcess('json_to_yaml', jsonText);
      else output = core.formatJson(jsonText, { indent: jsonIndent(), minify: json.view === 'minify' });
      if (seq !== json.seq) return;
      json.output = output;
      clearJsonError(source);
      renderJsonOutput(output);
      valid.textContent = kind === 'yaml' ? '✓ Valid YAML' : '✓ Valid JSON';
      valid.className = 'ok-devlive-ok';
      setStatus(status, '✓ Formatted as you type', 'ok');
      setJsonActions(true);
    } catch (error) {
      if (seq !== json.seq) return;
      detected.textContent = kind === 'yaml' ? 'YAML · 1 error' : detected.textContent;
      valid.textContent = '✕ Not valid';
      valid.className = 'ok-devlive-bad';
      showJsonError({ title: error?.message || 'This input could not be formatted.', explain: kind === 'yaml' ? 'JSON starts with { or [. Anything else is read as YAML.' : '' }, source);
      setStatus(status, '✕ 1 error', 'bad');
      setJsonActions(false);
    }
  }

  const scheduleJson = debounce(runJson);

  function bindJson() {
    const input = byId('devlive-json-input');
    if (!input) return;
    input.addEventListener('input', scheduleJson);
    input.addEventListener('scroll', () => {
      byId('devlive-json-gutter').scrollTop = input.scrollTop;
      const band = byId('devlive-json-band');
      if (!band.hidden) band.style.top = `calc(10px + ${(Number(band.dataset.line) - 1)} * 12px * 1.6 - ${input.scrollTop}px)`;
    });
    const tabs = [...doc.querySelectorAll('[data-json-view]')];
    for (const tab of tabs) tab.addEventListener('click', () => { json.view = tab.dataset.jsonView; selectTab(tabs, tab); byId('devlive-json-indent').disabled = json.view !== 'pretty'; runJson(); });
    byId('devlive-json-indent').addEventListener('change', runJson);
    byId('devlive-json-error').addEventListener('click', event => {
      const fix = event.target.closest?.('[data-json-fix]');
      if (fix) { input.value = core.fixJson(input.value, fix.dataset.jsonFix); runJson(); input.focus(); return; }
      const go = event.target.closest?.('[data-json-goto]');
      if (go) {
        const offset = Number(go.dataset.jsonGoto);
        const lineStart = input.value.lastIndexOf('\n', offset - 1) + 1;
        const lineEnd = input.value.indexOf('\n', offset);
        input.focus();
        input.setSelectionRange(lineStart, lineEnd < 0 ? input.value.length : lineEnd);
      }
    });
    byId('devlive-json-copy').addEventListener('click', () => { if (json.output) copyText(json.output, byId('devlive-json-status')); });
    byId('devlive-json-download').addEventListener('click', () => {
      if (!json.output) return;
      const yaml = json.view === 'yaml';
      download(new Blob([json.output], { type: yaml ? 'text/yaml;charset=utf-8' : 'application/json' }), `${json.fileName}.${yaml ? 'yaml' : 'json'}`, byId('devlive-json-status'));
    });
    bindFile('devlive-json-open', 'devlive-json-file', async file => {
      if (file.size > core.MAX_TEXT_BYTES) { setStatus(byId('devlive-json-status'), 'That file is larger than 1 MiB.', 'bad'); return; }
      input.value = await file.text();
      json.fileName = file.name.replace(/\.[^.]+$/, '') || 'formatted';
      runJson();
    });
  }

  function bindFile(linkId, inputId, onFile) {
    const link = byId(linkId);
    const picker = byId(inputId);
    if (!link || !picker) return;
    link.addEventListener('click', () => picker.click());
    picker.addEventListener('change', async () => {
      const file = picker.files?.[0];
      picker.value = '';
      if (file) await onFile(file);
    });
  }

  // ---- URL Encoder & Decoder ----

  const url = { mode: 'component', edited: 'plain' };

  function renderUrlParts(source) {
    const card = byId('devlive-url-parts');
    const body = byId('devlive-url-parts-body');
    const parts = core.urlParts(source);
    body.replaceChildren();
    if (!parts) { card.hidden = true; return; }
    byId('devlive-url-parts-note').textContent = parts.full ? '· from the full URL' : '· query parameters';
    for (const [name, value] of parts.rows) {
      const row = doc.createElement('tr');
      row.append(text('td', name, 'key'), text('td', value, 'mono'));
      body.append(row);
    }
    card.hidden = false;
  }

  function runUrl(from) {
    const plain = byId('devlive-url-plain');
    const encoded = byId('devlive-url-encoded');
    const error = byId('devlive-url-error');
    url.edited = from;
    error.hidden = true;
    plain.removeAttribute('aria-invalid');
    encoded.removeAttribute('aria-invalid');
    try {
      if (from === 'plain') encoded.value = plain.value ? core.urlEncode(plain.value, url.mode) : '';
      else plain.value = encoded.value ? core.urlDecode(encoded.value, url.mode) : '';
    } catch (problem) {
      error.textContent = problem.message;
      error.hidden = false;
      (from === 'plain' ? plain : encoded).setAttribute('aria-invalid', 'true');
    }
    const copy = byId('devlive-url-copy');
    copy.textContent = from === 'plain' ? 'Copy encoded' : 'Copy plain text';
    copy.disabled = !error.hidden || !(from === 'plain' ? encoded.value : plain.value);
    renderUrlParts(error.hidden ? plain.value : '');
    setStatus(byId('devlive-url-status'), "Copies the side you didn't type in");
  }

  function bindUrl() {
    const plain = byId('devlive-url-plain');
    if (!plain) return;
    // One timer for both fields: only the side typed last drives the other, so a quick switch never overwrites it.
    const run = debounce(side => runUrl(side));
    plain.addEventListener('input', () => run('plain'));
    byId('devlive-url-encoded').addEventListener('input', () => run('encoded'));
    const tabs = [...doc.querySelectorAll('[data-url-mode]')];
    for (const tab of tabs) tab.addEventListener('click', () => { url.mode = tab.dataset.urlMode; selectTab(tabs, tab); runUrl(url.edited); });
    byId('devlive-url-copy').addEventListener('click', () => {
      const value = url.edited === 'plain' ? byId('devlive-url-encoded').value : plain.value;
      if (value) copyText(value, byId('devlive-url-status'), url.edited === 'plain' ? 'Encoded text copied.' : 'Plain text copied.');
    });
  }

  // ---- Offline JWT Inspector ----

  const jwt = { decoded: null, seq: 0 };

  function renderJwt() {
    const input = byId('devlive-jwt-input');
    const error = byId('devlive-jwt-error');
    const colored = byId('devlive-jwt-colored');
    const card = byId('devlive-jwt-card');
    const signature = byId('devlive-jwt-signature');
    const copy = byId('devlive-jwt-copy');
    jwt.decoded = null;
    error.hidden = true;
    input.removeAttribute('aria-invalid');
    byId('devlive-jwt-sig-state').textContent = 'Signature not checked.';
    if (!input.value.trim()) {
      colored.hidden = true; card.hidden = true; signature.hidden = true; copy.disabled = true;
      setStatus(byId('devlive-jwt-status'), 'Decoded on this Mac');
      return;
    }
    let decoded;
    try { decoded = core.decodeJwt(input.value); }
    catch (problem) {
      error.textContent = problem.message;
      error.hidden = false;
      input.setAttribute('aria-invalid', 'true');
      colored.hidden = true; card.hidden = true; signature.hidden = true; copy.disabled = true;
      setStatus(byId('devlive-jwt-status'), "✕ Can't decode this token", 'bad');
      return;
    }
    jwt.decoded = decoded;
    colored.replaceChildren(text('span', decoded.parts[0], 'ok-jwt-h'), doc.createTextNode('.'), text('span', decoded.parts[1], 'ok-jwt-p'), doc.createTextNode('.'), text('span', decoded.parts[2], 'ok-jwt-s'));
    colored.hidden = false;
    const timing = core.jwtTiming(decoded.payload);
    byId('devlive-jwt-dot').dataset.tone = timing.tone;
    byId('devlive-jwt-headline').textContent = timing.headline;
    byId('devlive-jwt-detail').textContent = timing.detail;
    const body = byId('devlive-jwt-claims');
    body.replaceChildren();
    for (const [name, value, readable] of core.jwtRows(decoded)) {
      const row = doc.createElement('tr');
      const cell = text('td', value, 'mono');
      if (readable) cell.append(text('span', ` · ${readable}`, 'ok-devlive-hint'));
      row.append(text('td', name, 'key'), cell);
      body.append(row);
    }
    card.hidden = false;
    signature.hidden = false;
    copy.disabled = false;
    setStatus(byId('devlive-jwt-status'), 'Decoded on this Mac');
    const key = byId('devlive-jwt-key-input');
    if (!byId('devlive-jwt-key').hidden && key.value.trim()) checkJwt();
  }

  async function checkJwt() {
    if (!jwt.decoded) return;
    const seq = ++jwt.seq;
    const result = await core.verifyJwt(jwt.decoded, byId('devlive-jwt-key-input').value);
    if (seq !== jwt.seq) return;
    const state = byId('devlive-jwt-sig-state');
    state.textContent = result.ok ? `✓ ${result.message}` : result.message;
    state.className = result.ok ? 'ok-devlive-ok' : 'ok-devlive-bad';
  }

  function bindJwt() {
    const input = byId('devlive-jwt-input');
    if (!input) return;
    input.addEventListener('input', debounce(renderJwt));
    byId('devlive-jwt-check').addEventListener('click', () => {
      const box = byId('devlive-jwt-key');
      box.hidden = !box.hidden;
      if (!box.hidden) byId('devlive-jwt-key-input').focus();
    });
    byId('devlive-jwt-key-input').addEventListener('input', debounce(checkJwt));
    byId('devlive-jwt-copy').addEventListener('click', () => {
      if (jwt.decoded) copyText(JSON.stringify(jwt.decoded.payload, null, 2), byId('devlive-jwt-status'), 'Payload copied.');
    });
  }

  function forgetJwt() {
    const input = byId('devlive-jwt-input');
    const key = byId('devlive-jwt-key-input');
    if (input) input.value = '';
    if (key) key.value = '';
    if (byId('devlive-jwt-key')) byId('devlive-jwt-key').hidden = true;
    jwt.decoded = null;
    if (input) renderJwt();
  }

  // ---- Spreadsheet & Data Converter ----

  const data = { file: null, sheets: [], blob: null, text: '', seq: 0, baseName: 'converted' };

  function dataSource() {
    if (data.file) {
      const ext = data.file.name.split('.').pop().toLowerCase();
      return { blob: data.file, name: data.file.name, ext: ext === 'yml' ? 'yaml' : ext === 'tab' || ext === 'txt' ? (ext === 'tab' ? 'tsv' : 'csv') : ext };
    }
    const source = byId('devlive-data-input').value;
    if (!source.trim()) return null;
    const chosen = byId('devlive-data-from').value;
    const ext = chosen === 'auto' ? core.detectDataFormat(source) : chosen;
    return { blob: new Blob([source], { type: 'text/plain' }), name: `pasted.${ext}`, ext };
  }

  function syncDataMenus(sourceExt) {
    const to = byId('devlive-data-to');
    for (const option of to.options) option.disabled = option.value === sourceExt;
    if (to.value === sourceExt) to.value = [...to.options].find(option => !option.disabled).value;
    const from = byId('devlive-data-from');
    for (const option of from.options) if (['xlsx', 'xls'].includes(option.value)) option.disabled = !data.file;
  }

  function renderDataPreview(target, output, note = '') {
    const preview = byId('devlive-data-preview');
    preview.replaceChildren();
    if (['csv', 'tsv'].includes(target) && typeof output === 'string') {
      const { rows, truncated } = core.parseDelimited(output, target === 'tsv' ? '\t' : ',');
      const table = doc.createElement('table');
      table.className = 'ok-data-table';
      rows.forEach((cells, index) => {
        const row = doc.createElement('tr');
        for (const cell of cells) row.append(text(index === 0 ? 'th' : 'td', cell));
        table.append(row);
      });
      preview.append(table);
      if (truncated) preview.append(text('p', `Showing the first ${core.PREVIEW_ROWS} rows. Download for the rest.`, 'ok-devlive-empty'));
    } else {
      const shown = output.length > core.PREVIEW_LIMIT_CHARS ? `${output.slice(0, core.PREVIEW_LIMIT_CHARS)}\n…` : output;
      preview.append(text('pre', shown, 'ok-devlive-code'));
    }
    if (note) preview.prepend(text('p', note, 'ok-devlive-empty'));
  }

  async function convertBlob(source, target) {
    const body = new FormData();
    body.append('target_format', target);
    if (source.ext === 'xlsx') body.append('sheet_name', byId('devlive-data-sheet').value);
    body.append('file', source.blob, source.name);
    const response = await win.fetch(win.officekitApiUrl('/api/convert/data'), { method: 'POST', body });
    if (!response.ok) {
      let detail = '';
      try { detail = (await response.json())?.detail; } catch { /* keep the generic message */ }
      throw Object.assign(new Error(typeof detail === 'string' && detail ? detail : 'This data could not be converted.'), { inputError: response.status < 500 });
    }
    return response.blob();
  }

  async function loadSheets(file) {
    const select = byId('devlive-data-sheet');
    select.replaceChildren();
    select.hidden = true;
    if (!/\.xlsx$/i.test(file.name)) return;
    const body = new FormData();
    body.append('file', file, file.name);
    const response = await win.fetch(win.officekitApiUrl('/api/convert/data/sheets'), { method: 'POST', body });
    const result = response.ok ? await response.json().catch(() => null) : null;
    const sheets = Array.isArray(result?.sheets) ? result.sheets.filter(name => typeof name === 'string').slice(0, 256) : [];
    for (const name of sheets) { const option = doc.createElement('option'); option.value = name; option.textContent = name; select.append(option); }
    select.hidden = sheets.length < 2;
  }

  async function runData() {
    const seq = ++data.seq;
    const status = byId('devlive-data-status');
    const valid = byId('devlive-data-valid');
    const target = byId('devlive-data-to').value;
    const source = dataSource();
    data.blob = null; data.text = '';
    byId('devlive-data-download').disabled = true;
    byId('devlive-data-copy').disabled = true;
    if (!source) {
      byId('devlive-data-detected').textContent = '';
      valid.textContent = '';
      byId('devlive-data-preview').replaceChildren(text('p', 'The converted result appears here.', 'ok-devlive-empty'));
      setStatus(status, '');
      return;
    }
    syncDataMenus(source.ext);
    const finalTarget = byId('devlive-data-to').value;
    byId('devlive-data-detected').textContent = data.file ? `${source.ext.toUpperCase()} file` : `${source.ext.toUpperCase()}${byId('devlive-data-from').value === 'auto' ? ' detected' : ''}`;
    if (source.blob.size > core.MAX_TEXT_BYTES * 64) { setStatus(status, 'That file is larger than 64 MiB.', 'bad'); return; }
    valid.textContent = 'Converting…';
    valid.className = '';
    try {
      const blob = await convertBlob(source, finalTarget);
      if (seq !== data.seq) return;
      data.blob = blob;
      if (finalTarget === 'xlsx') {
        const csv = await (await convertBlob(source, 'csv')).text();
        if (seq !== data.seq) return;
        renderDataPreview('csv', csv, `Excel workbook · ${blob.size.toLocaleString()} bytes. The table it holds:`);
      } else {
        data.text = await blob.text();
        if (seq !== data.seq) return;
        renderDataPreview(finalTarget, data.text);
      }
      valid.textContent = `✓ ${finalTarget.toUpperCase()}`;
      valid.className = 'ok-devlive-ok';
      byId('devlive-data-download').disabled = false;
      byId('devlive-data-download').textContent = `Download .${finalTarget}`;
      byId('devlive-data-copy').disabled = !data.text;
      setStatus(status, '✓ Converted as you type', 'ok');
    } catch (error) {
      if (seq !== data.seq) return;
      valid.textContent = '✕ Not converted';
      valid.className = 'ok-devlive-bad';
      byId('devlive-data-preview').replaceChildren(text('p', error?.message || 'This data could not be converted.', 'ok-devlive-empty ok-devlive-bad'));
      setStatus(status, '✕ Check the input and the From menu', 'bad');
    }
  }

  async function useDataFile(file) {
    data.file = file;
    data.baseName = file.name.replace(/\.[^.]+$/, '') || 'converted';
    byId('devlive-data-file-name').textContent = `${file.name} · ${file.size.toLocaleString()} bytes`;
    byId('devlive-data-file-row').hidden = false;
    byId('devlive-data-input').hidden = true;
    const ext = file.name.split('.').pop().toLowerCase();
    const from = byId('devlive-data-from');
    from.value = [...from.options].some(option => option.value === ext) ? ext : 'auto';
    syncDataMenus(ext);
    try { await loadSheets(file); } catch { /* one sheet is used */ }
    runData();
  }

  function bindData() {
    const input = byId('devlive-data-input');
    if (!input) return;
    const schedule = debounce(runData);
    input.addEventListener('input', () => { data.baseName = 'converted'; schedule(); });
    for (const id of ['devlive-data-from', 'devlive-data-to', 'devlive-data-sheet']) byId(id).addEventListener('change', runData);
    bindFile('devlive-data-open', 'devlive-data-file', useDataFile);
    byId('devlive-data-clear-file').addEventListener('click', () => {
      data.file = null;
      byId('devlive-data-file-row').hidden = true;
      input.hidden = false;
      byId('devlive-data-from').value = 'auto';
      input.focus();
      runData();
    });
    const drop = byId('devlive-data-drop');
    drop.addEventListener('dragover', event => { event.preventDefault(); drop.classList.add('is-dragover'); });
    drop.addEventListener('dragleave', () => drop.classList.remove('is-dragover'));
    drop.addEventListener('drop', event => {
      event.preventDefault();
      drop.classList.remove('is-dragover');
      const file = event.dataTransfer?.files?.[0];
      if (file) useDataFile(file);
    });
    byId('devlive-data-download').addEventListener('click', () => {
      const target = byId('devlive-data-to').value;
      if (data.blob) download(data.blob, `${data.baseName}.${target}`, byId('devlive-data-status'));
    });
    byId('devlive-data-copy').addEventListener('click', () => { if (data.text) copyText(data.text, byId('devlive-data-status')); });
  }

  // ---- shared: open, keyboard, leaving ----

  const FOCUS = { json_formatter: 'devlive-json-input', url_codec: 'devlive-url-plain', jwt_inspector: 'devlive-jwt-input', data_convert: 'devlive-data-input' };
  const COPY = { json_formatter: 'devlive-json-copy', url_codec: 'devlive-url-copy', jwt_inspector: 'devlive-jwt-copy', data_convert: 'devlive-data-copy' };
  const OPEN = { json_formatter: 'devlive-json-file', data_convert: 'devlive-data-file' };
  let current = null;

  function open(mode) {
    if (current === 'jwt_inspector' && mode !== 'jwt_inspector') forgetJwt();
    current = mode;
  }

  function onKey(event) {
    if (!current || !(event.metaKey || event.ctrlKey)) return;
    const panel = byId(`devlive-${current.replaceAll('_', '-')}-panel`);
    if (!panel || panel.hidden || byId('tab-converter')?.classList.contains('hidden')) return;
    const key = event.key.toLowerCase();
    if (key === 'enter') {
      const copy = byId(COPY[current]);
      if (copy && !copy.disabled) { event.preventDefault(); copy.click(); }
    } else if (key === 'o' && OPEN[current]) {
      event.preventDefault();
      byId(OPEN[current])?.click();
    } else if (key === 'l') {
      event.preventDefault();
      byId(FOCUS[current])?.focus();
    }
  }

  function onTabShown() {
    // The JWT is cleared once the converter page is left, so the token never lingers.
    const converter = byId('tab-converter');
    if (converter && converter.classList.contains('hidden') && current === 'jwt_inspector') forgetJwt();
  }

  function bindUtilitiesLink() {
    doc.addEventListener('click', event => {
      const link = event.target.closest?.('[data-devlive-utilities]');
      if (!link || typeof win.setConverterMode !== 'function') return;
      link.closest('details')?.removeAttribute('open');
      win.setConverterMode('developer_tools');
      const select = byId('developer-tools-operation');
      if (select) { select.value = link.dataset.devliveUtilities; if (typeof win.updateDeveloperToolsMode === 'function') win.updateDeveloperToolsMode(); }
      byId('developer-tools-input')?.focus();
    });
  }

  function bind() {
    if (doc.documentElement?.dataset.devliveBound === 'true') return;
    if (doc.documentElement) doc.documentElement.dataset.devliveBound = 'true';
    bindJson(); bindUrl(); bindJwt(); bindData(); bindUtilitiesLink();
    doc.addEventListener('keydown', onKey);
    doc.addEventListener('officekit:tab-shown', onTabShown);
  }

  win.OfficeKitDevLive = Object.freeze({ open, runJson, runUrl, renderJwt, runData, forgetJwt });
  if (doc.readyState === 'loading') doc.addEventListener('DOMContentLoaded', bind, { once: true });
  else bind();
})(window);

// ---- Network diagnostics page (approved mock developer-tools, 2026-12-04) -------------------------
// "Check a host": one field; Enter runs DNS, then a ping unless DNS already says the host can't be reached.
// "This Mac": loads on open and re-reads while visible. One button in the bar: Copy report / Copy all.
// Requests and response validation reuse officekitNetworkQueryDns / officekitNetworkRequest from index.html.
(function networkDiagnosticsPage(win) {
  'use strict';

  const core = win.OfficeKitDevLiveCore;
  const doc = win.document;
  if (!core || !doc || typeof doc.addEventListener !== 'function' || typeof doc.querySelector !== 'function') return;
  const MAC_REFRESH_MS = 10000;
  const RECENT_LIMIT = 5;
  const FIRST_USE_KEY = 'officekit.network.whatLeaves.v1';
  const byId = id => doc.getElementById(id);
  const text = (tag, value, className) => { const node = doc.createElement(tag); node.textContent = value; if (className) node.className = className; return node; };
  const timeNow = () => new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });

  // Recent hosts stay in memory for this session only; nothing is written to disk.
  const state = { section: 'host', seq: 0, report: '', hostStatus: null, macText: '', macSignature: '', macTimer: null, lastMac: null, recent: [], showOthers: false };

  function setStatus(message, tone = '') {
    const node = byId('network-status');
    if (!node) return;
    node.textContent = message;
    if (tone) node.dataset.devliveTone = tone; else delete node.dataset.devliveTone;
  }

  function syncCopy() {
    const button = byId('network-copy');
    if (!button) return;
    button.textContent = state.section === 'mac' ? 'Copy all' : 'Copy report';
    button.disabled = !(state.section === 'mac' ? state.macText : state.report);
  }

  function copyAction(label, value) {
    // A row action, styled as a text link: no icon, and not counted toward the button limit.
    const button = text('button', 'Copy', 'ok-row-action ok-text-link');
    button.type = 'button';
    button.dataset.networkCopy = value;
    button.setAttribute('aria-label', `Copy ${label}`);
    return button;
  }

  function card(title, smallText, tone) {
    const box = doc.createElement('section');
    box.className = 'ok-devlive-card';
    const heading = doc.createElement('h3');
    if (tone) { const dot = text('span', '●', 'ok-devlive-dot'); dot.dataset.tone = tone; dot.setAttribute('aria-hidden', 'true'); heading.append(dot); }
    heading.append(text('span', title));
    if (smallText) heading.append(text('small', smallText));
    box.append(heading);
    return box;
  }

  function options() {
    const recordType = byId('network-dns-record-type').value;
    const nameserver = byId('network-dns-nameserver').value.trim();
    const timeout = Number(byId('network-timeout').value);
    const count = Number(byId('network-ping-count').value);
    return { recordType, nameserver, selector: byId('network-dns-selector').value.trim(), timeout, count };
  }

  function validOptions(opts) {
    if (!Number.isInteger(opts.count) || opts.count < 1 || opts.count > 10) return 'Ping count must be a whole number from 1 to 10.';
    if (!(opts.timeout >= 0.2 && opts.timeout <= 5)) return 'Timeout must be from 0.2 to 5 seconds.';
    if (opts.nameserver && !win.officekitNetworkValidIp?.(opts.nameserver)) return 'The DNS server must be an IPv4 or IPv6 address.';
    return null;
  }

  function renderPing(result) {
    const summary = core.pingSummary(result);
    const box = card(summary.headline, summary.detail ? `· ${summary.detail}` : '', summary.tone);
    box.dataset.networkCard = 'ping';
    const latency = result.latency_ms;
    if (latency) {
      const scale = Math.max(latency.max * 1.15, 1);
      const range = doc.createElement('div');
      range.className = 'ok-net-range';
      range.setAttribute('role', 'img');
      range.setAttribute('aria-label', `Round trip from ${core.ms(latency.min)} to ${core.ms(latency.max)}, average ${core.ms(latency.avg)}`);
      const span = doc.createElement('i');
      span.style.left = `${(latency.min / scale) * 100}%`;
      span.style.width = `${Math.max(1, ((latency.max - latency.min) / scale) * 100)}%`;
      const mark = doc.createElement('b');
      mark.style.left = `${(latency.avg / scale) * 100}%`;
      range.append(span, mark);
      const stats = doc.createElement('div');
      stats.className = 'ok-net-stats';
      for (const [label, value] of [['Min', latency.min], ['Average', latency.avg], ['Max', latency.max], ['Jitter', latency.stddev]]) {
        const cell = doc.createElement('div');
        cell.append(text('small', label), text('b', core.ms(value)));
        stats.append(cell);
      }
      box.append(range, stats);
    }
    if (summary.note) box.append(text('p', summary.note, 'ok-devlive-hint'));
    return box;
  }

  function renderDns(items, resolver, duration) {
    const box = card('DNS', `· ${resolver} · ${duration} ms`);
    box.dataset.networkCard = 'dns';
    const table = doc.createElement('table');
    table.className = 'ok-devlive-table';
    const head = doc.createElement('tr');
    head.append(text('th', 'Type'), text('th', 'Value'), text('th', ''));
    table.append(head);
    const explanations = [];
    for (const item of items) {
      if (item.status !== 'fulfilled') {
        const row = doc.createElement('tr');
        row.append(text('td', item.type), text('td', 'Lookup failed', 'mono'), text('td', ''));
        table.append(row);
        continue;
      }
      const value = item.value;
      const records = value.records.map(record => (typeof record === 'string' ? record : `${record.preference} ${record.exchange}`));
      if (!records.length) {
        const row = doc.createElement('tr');
        row.append(text('td', value.record_type), text('td', '—', 'mono'), text('td', ''));
        table.append(row);
      }
      for (const record of records) {
        const row = doc.createElement('tr');
        const action = doc.createElement('td');
        action.className = 'act';
        action.append(copyAction(`${value.record_type} record`, record));
        row.append(text('td', value.record_type), text('td', record, 'mono'), action);
        table.append(row);
      }
      if (value.truncated) explanations.push({ intro: `Only the first 100 ${value.record_type} records are shown.`, points: [] });
      const explanation = ['success', 'no_records'].includes(value.status) && typeof win.officekitDnsExplain === 'function' ? win.officekitDnsExplain(value.record_type, value) : null;
      if (explanation && (explanation.points.length || ['SPF', 'DKIM', 'TXT', 'MX'].includes(value.record_type))) explanations.push(explanation);
    }
    box.append(table);
    if (explanations.length) {
      const details = doc.createElement('details');
      details.append(text('summary', 'What these records mean', 'ok-text-link'));
      for (const explanation of explanations) {
        details.append(text('p', explanation.intro, 'ok-net-explain-intro'));
        if (explanation.points.length) {
          const list = doc.createElement('ul');
          list.className = 'ok-net-explain';
          for (const point of explanation.points) list.append(text('li', point));
          details.append(list);
        }
      }
      box.append(details);
    }
    return box;
  }

  function rememberHost(host) {
    state.recent = [host, ...state.recent.filter(item => item !== host)].slice(0, RECENT_LIMIT);
    const holder = byId('network-recent');
    holder.replaceChildren();
    holder.className = 'ok-net-recent';
    for (const item of state.recent) {
      const link = text('button', item, 'ok-text-link');
      link.type = 'button';
      link.dataset.networkHost = item;
      holder.append(link);
    }
    byId('network-recent-wrap').hidden = state.recent.length === 0;
  }

  function showFirstUseNote() {
    let seen = false;
    try { seen = win.localStorage?.getItem(FIRST_USE_KEY) === 'seen'; } catch { seen = false; }
    if (seen) return;
    byId('network-first-use').hidden = false;
    try { win.localStorage?.setItem(FIRST_USE_KEY, 'seen'); } catch { /* shown again next time */ }
  }

  async function checkHost(raw) {
    const host = core.normalizeHost(raw);
    const result = byId('network-host-result');
    if (!host) {
      setStatus('Enter a host name such as example.com, or an IP address.', 'bad');
      byId('network-host-input').setAttribute('aria-invalid', 'true');
      return;
    }
    byId('network-host-input').removeAttribute('aria-invalid');
    const opts = options();
    const problem = validOptions(opts);
    if (problem) { setStatus(problem, 'bad'); byId('network-options').open = true; return; }
    if (opts.recordType === 'DKIM' && !opts.selector) { setStatus('Enter the DKIM selector in Options.', 'bad'); byId('network-options').open = true; return; }
    showFirstUseNote();
    byId('network-options').open = false;
    const seq = ++state.seq;
    state.report = '';
    syncCopy();
    rememberHost(host);
    setStatus(`Checking ${host}…`);
    result.replaceChildren(text('p', `Checking ${host}…`, 'ok-net-empty'));
    const resolver = opts.nameserver ? `resolver ${opts.nameserver}` : 'system resolver';
    let dnsItems = [];
    let stopReason = null;
    let duration = 0;
    if (!core.isIpAddress(host)) {
      let outcomes;
      try {
        outcomes = await win.officekitNetworkQueryDns({ hostname: host, recordType: opts.recordType, nameserver: opts.nameserver, selector: opts.selector, timeoutSeconds: opts.timeout });
      } catch (error) {
        if (seq !== state.seq) return;
        result.replaceChildren(text('p', error?.message || 'The DNS lookup could not start.', 'ok-net-empty ok-devlive-bad'));
        setStatus('✕ Check could not run', 'bad');
        return;
      }
      if (seq !== state.seq) return;
      const types = opts.recordType === 'ALL' ? ['A', 'AAAA', 'CNAME', 'NS', 'MX', 'TXT'] : [opts.recordType];
      dnsItems = outcomes.map((item, index) => ({ ...item, type: types[index] }));
      duration = Math.max(0, ...outcomes.filter(item => item.status === 'fulfilled').map(item => item.value.duration_ms));
      stopReason = core.dnsStopReason(host, outcomes);
    }
    const cards = [];
    let ping = null;
    if (stopReason) {
      const box = card(`Can't reach ${host}`, '· ping skipped', 'bad');
      box.dataset.networkCard = 'stop';
      box.append(text('p', stopReason, 'ok-devlive-hint'));
      cards.push(box);
    } else {
      setStatus(`Pinging ${host}…`);
      try {
        ping = await win.officekitNetworkRequest('ping', { target: host, count: opts.count, timeout_seconds: Math.min(10, opts.count + opts.timeout) });
        if (seq !== state.seq) return;
        cards.push(renderPing(ping));
      } catch (error) {
        if (seq !== state.seq) return;
        const box = card('Ping could not run', '', 'muted');
        box.dataset.networkCard = 'ping';
        box.append(text('p', error?.message || 'Ping is available on macOS.', 'ok-devlive-hint'));
        cards.push(box);
      }
    }
    // When DNS stopped the check and found nothing, the reason card says it all; an empty table adds nothing.
    const anyRecords = dnsItems.some(item => item.status === 'fulfilled' && item.value.records.length);
    if (dnsItems.length && (!stopReason || anyRecords)) cards.push(renderDns(dnsItems, resolver, duration));
    else if (!stopReason) {
      const box = card('DNS', '· an IP address needs no lookup');
      box.dataset.networkCard = 'dns';
      cards.push(box);
    }
    result.replaceChildren(...cards);
    const checkedAt = timeNow();
    state.report = core.reportText({ host, checkedAt, dns: dnsItems, ping, stopReason, resolver });
    syncCopy();
    // Results stay out of History on purpose: the hosts someone checks can be private.
    state.hostStatus = stopReason ? [`✕ Checked ${checkedAt} · ping skipped`, 'bad'] : [`✓ Checked ${checkedAt} · ${dnsItems.length ? 'DNS and ping' : 'ping'}`, 'ok'];
    setStatus(...state.hostStatus);
  }

  function renderMac(result) {
    const summary = core.macSummary(result);
    const holder = byId('network-mac-result');
    const main = summary.connection
      ? card(`Online via ${summary.connection}`, `· ${summary.interfaceName}`, 'ok')
      : card('No active connection', '· connect to Wi-Fi or Ethernet', 'bad');
    main.dataset.networkCard = 'mac';
    if (summary.rows.length) {
      const table = doc.createElement('table');
      table.className = 'ok-devlive-table';
      for (const [label, value] of summary.rows) {
        const row = doc.createElement('tr');
        const action = doc.createElement('td');
        action.className = 'act';
        action.append(copyAction(label, value));
        row.append(text('td', label, 'key'), text('td', value, 'mono'), action);
        table.append(row);
      }
      main.append(table);
    }
    const others = card('Other interfaces', summary.othersLabel);
    others.dataset.networkCard = 'others';
    const toggle = text('button', state.showOthers ? 'Hide' : 'Show', 'ok-text-link');
    toggle.type = 'button';
    toggle.dataset.networkOthers = 'toggle';
    toggle.setAttribute('aria-expanded', String(state.showOthers));
    others.querySelector('h3').append(toggle);
    if (state.showOthers) {
      const table = doc.createElement('table');
      table.className = 'ok-devlive-table';
      for (const item of summary.others) {
        const row = doc.createElement('tr');
        const stateText = item.is_up === null ? 'State unknown' : item.is_up ? 'Up' : 'Inactive';
        row.append(text('td', item.name, 'key'), text('td', stateText), text('td', item.addresses.map(address => address.address).join(', ') || '—', 'mono'));
        table.append(row);
      }
      others.append(table);
    }
    if (!summary.others.length) others.hidden = true;
    holder.replaceChildren(main, others);
    state.macText = core.macText(summary, result.interfaces);
    syncCopy();
    setStatus(`Read from this Mac at ${timeNow()} · nothing sent`);
  }

  async function loadMac({ quiet = false } = {}) {
    try {
      const result = await win.officekitNetworkRequest('interfaces', { include_addresses: true });
      const signature = JSON.stringify([result.active, result.interfaces]);
      if (quiet && signature === state.macSignature) return;
      state.macSignature = signature;
      state.lastMac = result;
      if (state.section === 'mac') renderMac(result);
      else { state.macText = core.macText(core.macSummary(result), result.interfaces); }
    } catch (error) {
      if (quiet) return;
      byId('network-mac-result').replaceChildren(text('p', error?.message || "This Mac's network details could not be read.", 'ok-net-empty ok-devlive-bad'));
      if (state.section === 'mac') setStatus("✕ Couldn't read this Mac's network", 'bad');
    }
  }

  const pageVisible = () => { const page = byId('tab-network'); return Boolean(page && !page.classList.contains('hidden')); };

  function scheduleMac() {
    win.clearInterval(state.macTimer);
    state.macTimer = null;
    if (state.section !== 'mac' || !pageVisible()) return;
    state.macTimer = win.setInterval(() => { if (!pageVisible() || state.section !== 'mac') { win.clearInterval(state.macTimer); state.macTimer = null; return; } loadMac({ quiet: true }); }, MAC_REFRESH_MS);
  }

  function selectSection(name) {
    const section = name === 'mac' || name === 'interfaces' ? 'mac' : ['host', 'dns', 'ping'].includes(name) ? 'host' : null;
    if (!section) return false;
    state.section = section;
    for (const tab of doc.querySelectorAll('[data-network-section]')) {
      const on = tab.dataset.networkSection === section;
      tab.setAttribute('aria-selected', String(on));
      tab.tabIndex = on ? 0 : -1;
    }
    byId('network-panel-host').hidden = section !== 'host';
    byId('network-panel-mac').hidden = section !== 'mac';
    if (section === 'mac') {
      if (state.lastMac) renderMac(state.lastMac);
      loadMac();
    } else {
      setStatus(...(state.hostStatus || ['']));
    }
    scheduleMac();
    syncCopy();
    const toolId = section === 'mac' ? 'network_interfaces' : name === 'ping' ? 'network_ping' : 'network_dns';
    win.officekitActiveToolId = toolId;
    const tools = typeof allToolsCache !== 'undefined' && Array.isArray(allToolsCache) ? allToolsCache : [];
    win.officekitActiveToolTitle = tools.find(tool => tool.id === toolId)?.name || 'Network diagnostics';
    win.OfficeKitToolActions?.refresh?.();
    return true;
  }

  function sectionFor(focusId) { return focusId === 'network-tab-mac' ? 'mac' : 'host'; }

  function bind() {
    const page = byId('tab-network');
    if (!page || page.dataset.bound === 'true') return;
    page.dataset.bound = 'true';
    byId('network-sections').addEventListener('click', event => {
      const tab = event.target.closest?.('[data-network-section]');
      if (tab) selectSection(tab.dataset.networkSection);
    });
    byId('network-sections').addEventListener('keydown', event => {
      if (!['ArrowLeft', 'ArrowRight'].includes(event.key)) return;
      const next = state.section === 'host' ? 'mac' : 'host';
      selectSection(next);
      byId(`network-tab-${next}`).focus();
      event.preventDefault();
    });
    byId('network-host-form').addEventListener('submit', event => { event.preventDefault(); checkHost(byId('network-host-input').value); });
    const dnsType = byId('network-dns-record-type');
    dnsType.addEventListener('change', () => { byId('network-dns-selector-field').hidden = dnsType.value !== 'DKIM'; });
    const preset = byId('network-dns-resolver-preset');
    const server = byId('network-dns-nameserver');
    // A preset only fills the IP box; typing another address switches the preset to "Other".
    preset.addEventListener('change', () => { if (preset.value !== 'custom') server.value = preset.value; else server.focus(); });
    server.addEventListener('input', () => { const match = [...preset.options].find(option => option.value === server.value.trim() && option.value !== 'custom'); preset.value = match ? match.value : server.value.trim() ? 'custom' : ''; });
    page.addEventListener('click', event => {
      const host = event.target.closest?.('[data-network-host]');
      if (host) { byId('network-host-input').value = host.dataset.networkHost; checkHost(host.dataset.networkHost); return; }
      const copy = event.target.closest?.('[data-network-copy]');
      if (copy) { copyValue(copy.dataset.networkCopy, 'Copied.'); return; }
      if (event.target.closest?.('[data-network-others]')) { state.showOthers = !state.showOthers; if (state.lastMac) renderMac(state.lastMac); }
    });
    byId('network-copy').addEventListener('click', () => {
      const value = state.section === 'mac' ? state.macText : state.report;
      if (value) copyValue(value, state.section === 'mac' ? 'Network details copied.' : 'Report copied.');
    });
    // This Mac is read on open (it is local), so "This Mac" and Copy all are ready without a button.
    doc.addEventListener('officekit:tab-shown', () => { if (pageVisible()) loadMac({ quiet: state.section !== 'mac' }); scheduleMac(); });
    win.addEventListener?.('online', () => { if (pageVisible() && state.section === 'mac') loadMac(); });
    win.addEventListener?.('offline', () => { if (pageVisible() && state.section === 'mac') loadMac(); });
  }

  async function copyValue(value, label) {
    try {
      if (typeof win.officekitCopyResultText === 'function') await win.officekitCopyResultText(value);
      else if (win.navigator?.clipboard?.writeText) await win.navigator.clipboard.writeText(value);
      else throw new Error('Clipboard access is unavailable.');
      win.officekitOutcome?.toast?.(label);
      setStatus(label, 'ok');
    } catch (error) {
      setStatus(error?.message || 'Copy failed.', 'bad');
    }
  }

  win.officekitSelectNetworkSection = selectSection;
  win.officekitNetworkSectionFor = sectionFor;
  win.OfficeKitNetworkPage = Object.freeze({ checkHost, loadMac, selectSection, state });
  if (doc.readyState === 'loading') doc.addEventListener('DOMContentLoaded', bind, { once: true });
  else bind();
})(window);
