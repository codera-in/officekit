// Activity (Phase E): the runs every tool records this session, read the way 1.0.190's assets/officekit-activity.js kept
// its records: running ones first, finished ones for 30 minutes, at most 20. Activity, its strip, the sidebar badge and
// Home all read runs() — one source. A run is {id, tool, title, state running|done|failed|cancelled, started, finished,
// output, error}, plus, while it runs, optional done/total/unit (or percent) and cancel(). Never a path, a password or file contents.
(function (window) {
  'use strict';
  const KEEP_MS = 30 * 60 * 1000, KEEP = 20, LAST = 50;
  const SOURCES = ['OfficeKitPdfRuns', 'OfficeKitPdfEditorRuns', 'OfficeKitFileRuns', 'OfficeKitImageRuns', 'OfficeKitMediaRuns', 'OfficeKitAudioRuns', 'OfficeKitStorageRuns'];
  const at = iso => Date.parse(iso || '');
  const ended = r => at(r.finished || r.started);

  function runs(win = window, now = Date.now()) {
    const all = SOURCES.flatMap(k => { try { return win[k] && typeof win[k].list === 'function' ? win[k].list() : []; } catch (_) { return []; } })
      .filter(r => r && typeof r.id === 'string' && typeof r.tool === 'string' && Number.isFinite(at(r.started)));
    const running = all.filter(r => r.state === 'running').sort((a, b) => at(b.started) - at(a.started));
    const recent = all.filter(r => r.state !== 'running' && now - ended(r) <= KEEP_MS).sort((a, b) => ended(b) - ended(a)).slice(0, KEEP);
    return { running, recent };
  }

  // What a card says (1.0.190 renderCard): the phase, the count while it runs, then the outcome.
  const PHASE = { done: 'Complete', failed: 'Could not complete', cancelled: 'Cancelled' };
  const n = v => Math.trunc(v).toLocaleString('en-US');
  function card(run, toolName, stopping = false) {
    const live = run.state === 'running', unit = run.unit || 'items';
    const total = Number.isFinite(run.total) && run.total > 0 ? run.total : null;
    const done = Number.isFinite(run.done) ? Math.max(0, total === null ? run.done : Math.min(run.done, total)) : null;
    return {
      name: run.title && run.title !== toolName ? `${toolName} · ${run.title}` : toolName,
      phase: live ? (stopping ? 'Stopping…' : 'Working') : PHASE[run.state] || 'Complete',
      pct: !live ? null : total !== null ? Math.round((done || 0) / total * 100) : Number.isFinite(run.percent) ? Math.round(Math.max(0, Math.min(100, run.percent))) : null,
      count: !live ? '' : total !== null ? `${n(done || 0)} of ${n(total)} ${unit} · ${n(total - (done || 0))} remaining` : done !== null ? `${n(done)} ${unit} processed` : '',
      sum: run.state === 'failed' ? run.error || 'The task could not be completed.' : run.state === 'cancelled' ? 'Stopped before it finished.' : run.state === 'done' ? 'The result is ready in this tool.' : '',
      meta: run.state === 'done' && run.output ? run.output : '',
      cancel: live && typeof run.cancel === 'function' && !stopping,
    };
  }

  // A tool's run list, the shape every *Runs source shares: the last 50 this session, read as copies.
  function recorder() {
    const RUNS = [];
    return Object.freeze({
      list: () => RUNS.map(r => ({ ...r })),
      start(tool, title, extra = {}) {
        const run = { id: window.crypto && window.crypto.randomUUID ? window.crypto.randomUUID() : String(Date.now() + Math.random()), tool, title, state: 'running', started: new Date().toISOString(), finished: null, output: '', error: '', ...extra };
        RUNS.unshift(run); RUNS.splice(LAST);
        return run;
      },
      end(run, state, patch = {}) { Object.assign(run, patch, { state, finished: new Date().toISOString() }); delete run.cancel; },
      drop(run) { const i = RUNS.indexOf(run); if (i >= 0) RUNS.splice(i, 1); },
    });
  }

  window.OfficeKitTasks = Object.freeze({ runs, card, recorder, KEEP_MS, KEEP, SOURCES });
})(window);
