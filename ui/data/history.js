// History (Phase E): a saved result as the History page draws it, from 1.0.190's record store snapshot and its
// presentation (legacy/index.html officekitSavedResultSummary / officekitSavedResultMarkup, in OfficeKitResults).
(function (window) {
  'use strict';
  const R = () => window.OfficeKitResults, HOME = () => window.OfficeKitHome;
  const scalar = v => v === null || ['string', 'number', 'boolean'].includes(typeof v);
  const isTable = v => Array.isArray(v) && v.length > 0 && v.every(row => row && typeof row === 'object' && !Array.isArray(row));
  const safe = fn => { try { return fn(); } catch (_) { return ''; } };
  const pairs = (s, data, section) => Object.entries(data && typeof data === 'object' && !Array.isArray(data) ? data : {})
    .filter(([, v]) => scalar(v)).map(([k, v]) => [R().fieldLabel(k, s), safe(() => R().displayValue(s, k, v, section))]);

  function record(s, now = new Date()) {
    const notes = s.kind === 'meeting-notes', made = s.createdAt || s.savedAt;
    const base = { id: s.id, tool: HOME().toolOf(s), title: s.title, notes, saved: HOME().when(Date.parse(s.savedAt), now), calc: new Date(made).toLocaleString(), snap: s };
    if (notes) return { ...base, meta: 'Markdown notes', markdown: String(s.result && s.result.markdown || ''), file: `officekit-meeting-notes-${String(made).slice(0, 10)}.md`, sum: [], inputs: [], tables: [], assume: [] };
    const result = s.result && typeof s.result === 'object' ? s.result : {};
    const first = safe(() => R().summary(s)[0]);
    const tables = Object.entries(result).filter(([k, v]) => isTable(v) && !(k === 'preview_schedule' && Array.isArray(result.schedule))).map(([k, rows]) => {
      const cols = [...new Set(rows.flatMap(row => Object.keys(row)))];
      return { title: R().fieldLabel(k), columns: cols.map(c => R().fieldLabel(c)), total: rows.length,
        rows: rows.slice(0, 50).map(row => cols.map(c => Object.hasOwn(row, c) ? safe(() => R().displayValue(s, c, row[c], 'table')) : '—')) };
    });
    const a = result.assumptions, assume = !a || typeof a !== 'object' ? [] : Array.isArray(a)
      ? a.map(x => ['', typeof x === 'string' ? x : JSON.stringify(x)])
      : Object.entries(a).map(([k, v]) => [R().fieldLabel(k), typeof v === 'string' ? v.replaceAll('_', ' ') : JSON.stringify(v)]);
    return { ...base, meta: first ? first.join(' ') : '', sum: pairs(s, result, 'results'), inputs: pairs(s, s.inputs, 'inputs'), tables, assume };
  }

  window.OfficeKitHistory = Object.freeze({ record });
})(window);
