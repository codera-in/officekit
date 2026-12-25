// The engine behind the tools (the Python API) runs only while a tool needs it: the shell starts it on the first request
// and holds that request until it is ready. Every API request passes through follow() (ui/data/api.js), so a person who
// waits is told why, a start that failed is said once, and work the engine lost is not shown as still there.
// What it looks like is ui/wire/helper.js. Rules and words: DESIGN_SYSTEM.md, "Tool helper starting".
(function (window) {
  'use strict';
  const SHOW_AFTER_MS = 300;
  // A request this soon after a press belongs to it. Polls never show anything of their own.
  const PRESS_MS = 1000;
  const STATES = ['stopped', 'starting', 'ready', 'stopping', 'failed'];
  // key(): what is open, when it uses the engine; else null. The page half replaces these.
  const page = { key: () => null, working: () => false, show() {}, clear() {}, notStarted() {}, restarted() {}, stopped() {} };
  const invoke = () => window.__TAURI__?.core?.invoke;
  // Without the app (a browser, tests) the API is simply there, so nothing is ever waited for.
  let state = 'ready';
  let readyAt = 0;
  let pressedAt = -Infinity;
  const waiting = new Set();

  const coming = () => state === 'starting' || state === 'stopping';
  function prewarm() {
    if (state !== 'ready' && state !== 'starting') invoke()?.('backend_prewarm').catch(() => {});
  }
  function press() {
    pressedAt = Date.now();
    if (page.key()) prewarm();
  }
  function setState(next) {
    if (!STATES.includes(next)) return;
    const before = state;
    state = next;
    if (next === 'ready') { readyAt = Date.now(); page.clear(); }
    // A quick restart can skip "stopped".
    if (['stopped', 'starting'].includes(next) && ['ready', 'stopping'].includes(before)) page.stopped();
  }

  /** Follows one API request. The press that caused it is read now, before anything is awaited. */
  function follow() {
    const pressed = Date.now() - pressedAt <= PRESS_MS;
    const key = page.key();
    return async answered => {
      const request = {};
      let timer;
      if (key) {
        waiting.add(request);
        // Asked again while it waits: the page may be drawn anew meanwhile.
        const look = () => {
          if (coming() && page.key() === key && (pressed || page.working())) page.show();
          timer = setTimeout(look, SHOW_AFTER_MS);
        };
        timer = setTimeout(look, SHOW_AFTER_MS);
      }
      try {
        const response = await answered;
        if (response.status === 502 || response.status === 503) {
          const code = (await response.clone().json().catch(() => null))?.error?.code;
          if (code === 'backend_unavailable' && pressed) page.notStarted();
          // Work was going on in the open tool, pressed just now or not.
          else if (code === 'backend_restarted' && (pressed || key)) page.restarted();
        }
        return response;
      } finally {
        clearTimeout(timer);
        if (waiting.delete(request) && !waiting.size) page.clear();
      }
    };
  }

  /** A time limit on an answer that does not count the engine's own start. Returns its cancel. */
  function limit(ms, late) {
    const from = Date.now();
    let timer;
    const check = () => {
      const left = coming() ? ms : ms - (Date.now() - Math.max(from, readyAt));
      if (left > 0) timer = setTimeout(check, left); else late();
    };
    timer = setTimeout(check, ms);
    return () => clearTimeout(timer);
  }

  async function start() {
    for (const type of ['pointerdown', 'click', 'keydown', 'change', 'drop']) window.document?.addEventListener(type, press, { capture: true, passive: true });
    const listen = window.__TAURI__?.event?.listen;
    if (!listen || !invoke()) return;
    try {
      await listen('backend-state', ({ payload }) => setState(payload?.state));
      setState((await invoke()('backend_state'))?.state);
    } catch (_) { /* an older or partial shell: requests still wait for the engine by themselves */ }
  }

  window.OfficeKitHelper = Object.freeze({ page, follow, limit, prewarm, setState });
  void start();
})(window);
