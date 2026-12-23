// The helper behind the file tools (the Python API) runs only while a tool needs it. This starts it when such a tool
// opens, and says "Initialising…" in the tool's own status line when an action has to wait for it.
(function (global) {
  'use strict';
  const TEXT = 'Initialising…';
  const SHOW_AFTER_MS = 300;
  // A request this soon after a press belongs to it. Polls and loads on open never show anything.
  const PRESS_MS = 1000;
  // Opening one of these does not start the helper: the app answers them itself, or only some of their actions need it.
  const WITHOUT_HELPER = new Set(['tab-tools', 'tab-history', 'tab-activity', 'tab-settings', 'tab-pricing', 'tab-quick-stats',
    'tab-system', 'tab-clipboard', 'tab-dictate', 'tab-screenshot']);
  const SLOTS = '.ok-action-dock__status,.officekit-result-action-status,#direct-file-status,.ok-outcome,.ok-pdf-status';
  const NOT_STARTED = ['OfficeKit could not start this tool.', 'Nothing was changed and your files are still listed. Close this and press the action again.'];
  const RESTARTED = ['OfficeKit had to restart this tool.', 'Files you saved are not affected. Press the action again.'];
  const PDF_LOST = ['OfficeKit had to restart this tool, and the open PDF was closed.', 'Files you saved are not affected. Changes since the last save are lost. Open the PDF again to continue.'];

  const doc = global.document;
  const outcome = () => global.officekitOutcome;
  const invoke = () => global.__TAURI__?.core?.invoke;
  // Without the app (a browser, tests) the API is simply there, so nothing is ever waited for.
  let state = 'ready';
  let press = null;
  let shown = null;
  const waiting = new Set();

  const isVisible = node => !node.closest('[hidden],.hidden');
  const openPage = () => [...doc.querySelectorAll('section[id^="tab-"]')].find(isVisible) || null;
  const usesHelper = page => !!page && !WITHOUT_HELPER.has(page.id);
  const pdfEditor = () => doc.getElementById('pdf-editor-workspace')?.pdfEditor;

  function prewarm() {
    if (state !== 'ready' && state !== 'starting') invoke()?.('backend_prewarm').catch(() => {});
  }

  function onPress(event) {
    const page = event.target?.closest?.('section[id^="tab-"]') || (event.target?.closest?.('dialog') ? openPage() : null);
    press = page && { page, at: Date.now() };
    if (usesHelper(page)) prewarm();
  }

  /** The page an action was just pressed on, when that page is still the open one. */
  function pressedPage() {
    return press && Date.now() - press.at <= PRESS_MS && isVisible(press.page) ? press.page : null;
  }

  function statusLine(page) {
    const slots = [...page.querySelectorAll(`${SLOTS},.ok-action-dock__status [role="status"]`)].filter(slot => {
      const tools = slot.closest('[data-officekit-action-for]')?.dataset.officekitActionFor;
      // A wrapper with the real line inside it is not a line: writing to it would remove what it holds.
      return !slot.children.length && isVisible(slot) && (!tools || tools.split(/\s+/).includes(global.officekitActiveToolId));
    });
    return slots.find(slot => slot.dataset.state === 'working') || slots.find(slot => slot.closest(outcome().dock)) || slots[0] || null;
  }

  function show(page) {
    const slot = !shown && statusLine(page);
    if (!slot) return;
    shown = { slot, text: slot.textContent, styled: slot.classList.contains('ok-outcome'), state: slot.dataset.state };
    outcome().show(slot, { state: 'working', text: TEXT });
    slot.dataset.starting = '';
  }

  function clear() {
    if (!shown) return;
    const { slot, text, styled, state: before } = shown;
    shown = null;
    delete slot.dataset.starting;
    if (slot.textContent !== TEXT) return; // the tool has something newer to say
    if (styled && (before === 'working' || before === 'info')) outcome().show(slot, { state: before, text });
    else {
      outcome().clear(slot);
      // An earlier result is not announced a second time.
      if (!styled) slot.textContent = text;
    }
  }

  function setState(next) {
    if (!['stopped', 'starting', 'ready', 'stopping', 'failed'].includes(next)) return;
    const before = state;
    state = next;
    if (next === 'ready') clear();
    // The helper kept the open PDF: gone after a crash, or after an idle stop once the PDF had expired. A quick restart
    // can skip "stopped".
    if (['stopped', 'starting'].includes(next) && ['ready', 'stopping'].includes(before) && pdfEditor()?.state?.document) lostPdf();
  }

  function lostPdf() {
    outcome().popup(PDF_LOST[0], PDF_LOST[1], doc, { keep: true });
    pdfEditor().forget();
  }

  /** Follows one API request. The press that caused it is read now, before anything is awaited. */
  function follow() {
    const page = pressedPage();
    if (!page) return response => response;
    const request = {};
    waiting.add(request);
    // A slow answer from the app itself leaves the helper stopped, and says nothing.
    const timer = setTimeout(() => { if (['starting', 'stopping'].includes(state) && isVisible(page)) show(page); }, SHOW_AFTER_MS);
    return async answered => {
      try {
        const response = await answered;
        if (response.status === 502 || response.status === 503) {
          const code = (await response.clone().json().catch(() => null))?.error?.code;
          if (code === 'backend_unavailable') outcome().popup(...NOT_STARTED, doc, { keep: true });
          else if (code === 'backend_restarted' && pdfEditor()?.state?.document) lostPdf();
          else if (code === 'backend_restarted') outcome().popup(...RESTARTED, doc, { keep: true });
        }
        return response;
      } finally {
        clearTimeout(timer);
        waiting.delete(request);
        if (!waiting.size) clear();
      }
    };
  }

  async function start() {
    for (const type of ['pointerdown', 'click', 'keydown', 'change', 'drop']) doc.addEventListener(type, onPress, { capture: true, passive: true });
    doc.addEventListener('officekit:tab-shown', () => { if (usesHelper(openPage())) prewarm(); });
    const listen = global.__TAURI__?.event?.listen;
    if (!listen || !invoke()) return;
    try {
      await listen('backend-state', ({ payload }) => setState(payload?.state));
      setState((await invoke()('backend_state'))?.state);
    } catch (_) { /* an older or partial shell: requests still wait for the helper by themselves */ }
  }

  global.officekitHelper = { follow, setState, start };
  void start();
})(window);
