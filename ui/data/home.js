// Home's "Pick up where you left off": this session's runs and the results saved on this Mac, newest first, at most four.
(function (window) {
  'use strict';
  // The four calculators 1.0.190 saved under another name, and its saved meeting notes (Phase E).
  const TOOL = { 'calculator.loan-emi': 'loan_emi', 'calculator.compound-interest': 'compound_interest', 'calculator.vat-sales-tax': 'vat_salestax', 'calculator.freelance-rate': 'freelance_rate', dictate_stt: 'meeting_notes' };
  const toolOf = s => TOOL[s.toolId] || s.toolId;
  const day = d => new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
  function when(ms, now) {
    const d = new Date(ms), days = Math.round((day(now) - day(d)) / 86400000);
    const time = new Intl.DateTimeFormat('en-GB', { hour: '2-digit', minute: '2-digit' }).format(d);
    return days === 0 ? `Today ${time}` : days === 1 ? `Yesterday ${time}` : new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short' }).format(d);
  }
  function first(summary, snapshot) {
    try { const row = summary(snapshot)[0]; return row ? row.join(' ') : ''; } catch (_) { return ''; }
  }
  function rows({ saved, runs, known, summary }, now = new Date()) {
    const all = [
      ...runs.map(r => {
        const live = r.state === 'running', at = Date.parse(live ? r.started : r.finished || r.started);
        return { at, live, row: live ? { id: r.tool, t: r.title, m: 'Running', w: '' }
          : r.state === 'failed' ? { id: r.tool, t: r.title, m: r.error, w: at, warn: 1 } : { id: r.tool, t: r.output || r.title, m: '', w: at } };
      }),
      // A saved result opens in History (Phase E); meeting notes show no text of their own here.
      ...saved.map(s => ({ at: Date.parse(s.savedAt), live: false, row: { id: toolOf(s), t: s.title, m: s.kind === 'meeting-notes' ? '' : first(summary, s), w: Date.parse(s.savedAt), hist: s.id } })),
    ];
    return all.filter(x => Number.isFinite(x.at) && known(x.row.id)).sort((a, b) => b.live - a.live || b.at - a.at).slice(0, 4)
      .map(({ row }) => ({ ...row, w: row.w && when(row.w, now) }));
  }
  window.OfficeKitHome = Object.freeze({ rows, when, toolOf });
})(window);
