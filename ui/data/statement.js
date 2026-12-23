// The Bank Statement Extractor's pure half (Phase D3b): the prototype's select labels as 1.0.190's form values, and
// 1.0.190's renderStatementResults copy (done headline, reconciliation banner, row status, excluded rows), its
// correction draft (beginStatementCorrection), Copy's text (officekit-results.js snapshotText for this snapshot) and the
// Download formats (the mounted result row's). No DOM, no network; statement contents are never kept here.
(function (window) {
  'use strict';
  const LOCALE = Object.freeze({ Automatic: 'auto', 'United States · 1,234.56': 'en-US', 'India · 12,34,567.89': 'en-IN', 'Germany · 1.234,56': 'de-DE', 'France · 1 234,56': 'fr-FR' });
  const DATE_ORDER = Object.freeze({ Automatic: 'auto', 'Day / Month / Year': 'DMY', 'Month / Day / Year': 'MDY', 'Year / Month / Day': 'YMD' });
  // An unknown label passes through, so 1.0.190's own check refuses it with its message.
  const pick = (map, label) => (Object.hasOwn(map, label) ? map[label] : String(label ?? ''));
  const locale = label => pick(LOCALE, label ?? 'Automatic');
  const dateOrder = label => pick(DATE_ORDER, label ?? 'Automatic');
  const plural = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
  const count = value => (Number.isSafeInteger(value) && value >= 0 ? value : 0);

  // The reconciliation banner and the done card's headline.
  function reconciliation(data) {
    const recon = (data && data.reconciliation) || {};
    const state = ['verified', 'partial', 'discrepancy', 'unverified'].includes(recon.status)
      ? recon.status : recon.valid === true ? 'verified' : recon.valid === false ? 'discrepancy' : 'unverified';
    const checked = count(recon.checked_rows), unchecked = count(recon.unverified_rows), mismatches = count(recon.discrepancies_count);
    const n = Array.isArray(data && data.transactions) ? data.transactions.length : 0;
    const check = { verified: 'the balances add up', partial: 'some balances checked', discrepancy: 'some balances do not add up', unverified: 'balances not checked' }[state];
    const banner = {
      verified: ['ok', 'Every balance adds up', `Each amount was checked against the balance next to it (${checked} row${checked === 1 ? '' : 's'}).`],
      partial: ['warn', 'Some rows could not be checked', `The amounts add up in ${checked} row${checked === 1 ? '' : 's'}. ${unchecked} other${unchecked === 1 ? '' : 's'} had too little to check, so read ${unchecked === 1 ? 'it' : 'them'} against your statement.`],
      discrepancy: ['bad', `${mismatches} row${mismatches === 1 ? ' does' : 's do'} not add up`, `The amount does not match the balance next to it. ${mismatches === 1 ? 'It is' : 'They are'} marked below; compare ${mismatches === 1 ? 'it' : 'them'} with your statement${unchecked ? `. ${unchecked} more could not be checked` : ''}.`],
      unverified: ['n', 'Read these rows against your statement', 'It shows no running balance to check the amounts with.'],
    }[state];
    return {
      state, checked, unchecked, mismatches, count: n, tone: banner[0], title: banner[1], message: banner[2],
      headline: `${n.toLocaleString('en-US')} ${n === 1 ? 'transaction' : 'transactions'} · ${check}`,
    };
  }

  // A row's status pill.
  function rowState(tx) {
    const s = {
      ok: ['Balance matched', 'ok'], baseline: ['Starting balance', 'n'], reconciliation_warning: ['Mismatch', 'bad'],
      unverified: [tx && tx.balance != null && tx.debit == null && tx.credit == null ? 'Amount not detected' : 'Not checked', tx && tx.balance != null && tx.debit == null && tx.credit == null ? 'warn' : 'n'],
    }[tx && tx.status] || ['Not checked', 'n'];
    return { label: s[0], tone: s[1] };
  }
  const amount = value => (value != null ? Number(value).toFixed(2) : '-');

  // Rows left out because their Date cell holds more than one date: the warning title, the first 20, the overflow line.
  function excludedRows(data) {
    const source = Array.isArray(data && data.raw_rows) ? data.raw_rows : [];
    return Array.isArray(data && data.excluded_rows)
      ? data.excluded_rows.filter(row => row && row.reason === 'multiple_dates' && Number.isSafeInteger(row.row_index) && row.row_index >= 0 && row.row_index < source.length && Array.isArray(source[row.row_index]))
      : [];
  }
  function excluded(data) {
    const rows = excludedRows(data), mapping = (data && data.column_mapping) || {}, source = (data && data.raw_rows) || [];
    if (!rows.length) return null;
    const shown = rows.slice(0, 20).map(row => {
      const cells = source[row.row_index];
      const date = Number.isSafeInteger(mapping.date) ? cells[mapping.date] : '', description = Number.isSafeInteger(mapping.desc) ? cells[mapping.desc] : '';
      return `Dates: ${String(date || 'not detected')} · Description: ${String(description || 'not detected')}`;
    });
    return {
      count: rows.length, items: shown,
      title: `${rows.length} source row${rows.length === 1 ? ' was' : 's were'} left out of the transaction list because the Date cell contains multiple dates.`,
      overflow: rows.length > shown.length ? `Showing ${shown.length} of ${rows.length} excluded rows.` : '',
    };
  }
  // The Review & correct cards for the excluded rows: source index, its date and description cells.
  function excludedCards(data) {
    const mapping = (data && data.column_mapping) || {}, source = (data && data.raw_rows) || [];
    return excludedRows(data).map(row => {
      const cells = source[row.row_index];
      return { index: row.row_index, date: String((Number.isSafeInteger(mapping.date) ? cells[mapping.date] : '') || ''), description: String((Number.isSafeInteger(mapping.desc) ? cells[mapping.desc] : '') || '') };
    });
  }

  // beginStatementCorrection: one editable row per transaction, linked to its source row when the raw cells match one.
  function draft(data) {
    if (!data || !Array.isArray(data.transactions)) return [];
    const raws = Array.isArray(data.raw_rows) ? data.raw_rows.map(row => JSON.stringify(row)) : null;
    return data.transactions.map(tx => {
      const raw = Array.isArray(tx.raw) ? JSON.stringify(tx.raw) : null, index = raw === null || !raws ? -1 : raws.indexOf(raw);
      return {
        date: String(tx.date ?? ''), description: String(tx.description ?? ''), debit: tx.debit == null ? '' : String(tx.debit),
        credit: tx.credit == null ? '' : String(tx.credit), balance: tx.balance == null ? '' : String(tx.balance), sourceRowIndex: index >= 0 ? index : null,
      };
    });
  }
  // The column mapping editor: the source headers (1.0.190's bounds) and the six fields.
  const MAP_FIELDS = Object.freeze([['date', 'Date', true], ['desc', 'Description', true], ['debit', 'Debit', false], ['credit', 'Credit', false], ['amount', 'Combined amount', false], ['balance', 'Balance', false]]);
  const headersOk = data => Array.isArray(data && data.headers) && data.headers.length >= 2 && data.headers.length <= 80 && data.headers.every(h => typeof h === 'string' && h.length <= 8000);

  // assets/officekit-results.js tableText/snapshotText for { title, inputs: { reconciliation_status }, result: { transactions } }.
  const humanLabel = key => String(key).replace(/[_-]+/g, ' ').replace(/([a-z])([A-Z])/g, '$1 $2').replace(/^./, c => c.toUpperCase());
  const valueText = v => (v === null || v === undefined ? 'Unavailable' : typeof v === 'object' ? JSON.stringify(v) : String(v));
  const cellText = v => valueText(v).replace(/[\t\r\n]+/g, ' ');
  function tableText(rows) {
    const keys = [...new Set(rows.flatMap(row => Object.keys(row)))];
    return [keys.map(humanLabel).join('\t'), ...rows.map(row => keys.map(key => cellText(row[key])).join('\t'))].join('\n');
  }
  const rowsOf = data => JSON.parse(JSON.stringify((data && data.transactions) || []));
  function copyText(data) {
    const status = (data && data.reconciliation && data.reconciliation.status) || 'unverified';
    return ['Bank statement extraction', '', 'Inputs', `${humanLabel('reconciliation_status')}: ${valueText(status)}`, '', 'Results', humanLabel('transactions'), tableText(rowsOf(data))].join('\n');
  }
  // Download: 1.0.190's CSV, XLSX and XLS routes, and the result row's text and JSON. The saved file is named after the statement.
  const FORMATS = Object.freeze([
    { id: 'xlsx', label: 'Excel', ext: 'xlsx', path: '/api/export/excel' },
    { id: 'csv', label: 'CSV', note: 'Opens in Numbers, Excel and most accounting apps', ext: 'csv', path: '/api/export/csv' },
    { id: 'xls', label: 'Excel 97–2004', more: true, ext: 'xls', path: '/api/export/xls' },
    { id: 'txt', label: 'Text with tabs', more: true, ext: 'txt', mime: 'text/plain;charset=utf-8', text: data => tableText(rowsOf(data)) },
    { id: 'json', label: 'JSON', more: true, ext: 'json', mime: 'application/json', text: data => JSON.stringify(rowsOf(data), null, 2) },
  ]);

  // "Statement-Nov.pdf" saved as Excel is "Statement-Nov transactions.xlsx".
  const fileName = (source, ext) => `${String(source || '').replace(/\.[^.]+$/, '').trim() || 'Statement'} transactions.${ext}`;

  window.OfficeKitStatement = Object.freeze({ fileName, LOCALE, DATE_ORDER, locale, dateOrder, reconciliation, rowState, amount, excluded, excludedCards, draft, MAP_FIELDS, headersOk, copyText, tableText, FORMATS, plural });
})(typeof window === 'undefined' ? globalThis : window);
