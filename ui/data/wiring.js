// Whether the app's own wiring took the prototype's place. The window is the approved prototype with the real app
// wired over it (ui/wire) in one start-up function, so a wiring step that throws would leave the prototype's own
// behaviour standing: its sample data and its made-up runs. The build (scripts/build-app-ui.mjs) runs every step in a
// try of its own, so one failure does not skip the rest, says finished() last, and asks check() after the start-up
// whether or not it threw. A failed or unfinished start closes the window with a plain message; nothing behind it can
// be used. It also keeps how each tool is wired (ui/wire/owned.js), which the tests read.
(function (window) {
  'use strict';
  const TITLE = 'OfficeKit could not start properly.';
  const SAYS = 'Part of the app did not load, so it is closed rather than show you something that is not real. Nothing on this Mac was changed. Quit OfficeKit and open it again. If you see this again, install the latest version.';
  // What a closed window no longer answers. Dropped files are refused as well, so the window never opens one itself.
  const HELD = ['keydown', 'keyup', 'keypress', 'click', 'dblclick', 'mousedown', 'pointerdown', 'contextmenu', 'input', 'change', 'paste', 'dragenter', 'dragover', 'drop'];
  const failed = [];
  let finished = false, closed = false, wiredAs = null;

  // A step that threw: its file and the error's own words (never a file's contents; wiring runs before any file is
  // chosen). The error still reaches the console and the page's error handlers, as it did before steps were guarded.
  function fail(step, error) {
    failed.push(Object.freeze({ step: String(step), message: String(error && error.message || error).slice(0, 200) }));
    window.setTimeout(() => { throw error; });
  }
  const ok = () => finished && failed.length === 0;

  function close(document) {
    if (closed) return;
    closed = true;
    const mac = document.getElementById('mac') || document.body;
    for (const el of mac.children) el.inert = true;
    const scrim = document.createElement('div'), box = document.createElement('div'), title = document.createElement('h2'), says = document.createElement('p');
    scrim.className = 'scrim on';
    box.id = 'ok-closed'; box.className = 'sheet on'; box.setAttribute('role', 'alertdialog'); box.setAttribute('aria-modal', 'true'); box.setAttribute('aria-labelledby', 'ok-closed-title');
    title.id = 'ok-closed-title'; title.textContent = TITLE;
    says.className = 'sub'; says.textContent = SAYS;
    box.append(title, says);
    if (failed.length) {
      const which = document.createElement('p');
      which.className = 'sub'; which.textContent = `Did not load: ${[...new Set(failed.map(f => f.step))].join(', ')}`;
      box.append(which);
    }
    mac.append(scrim, box);
  }
  function check(document) { if (!ok()) close(document); return ok(); }

  // Ahead of every listener the app adds, so a closed window answers nothing.
  if (typeof window.addEventListener === 'function') {
    for (const type of HELD) window.addEventListener(type, event => {
      if (!closed) return;
      event.stopImmediatePropagation();
      if (/^drag|^drop/.test(type)) event.preventDefault();
    }, true);
  }

  window.OfficeKitWiring = Object.freeze({
    TITLE, fail, check, ok,
    finished() { finished = true; },
    failed: () => failed.slice(),
    closed: () => closed,
    // ui/wire/owned.js hands over how a tool is wired; null is a tool the prototype would answer on its own.
    tools(fn) { wiredAs = fn; },
    tool: id => (wiredAs ? wiredAs(id) : null),
  });
})(window);
