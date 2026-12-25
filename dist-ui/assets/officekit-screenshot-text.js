// Screenshot editor: Copy text (OCR).
//
// Last tool in the rail, shortcut G. Choosing it reads the image as the editor shows it now (crop, blur and
// mask applied, so masked text is never copied) through POST /api/image-texts, on this Mac, and outlines every
// line found. With nothing chosen, Copy text copies all of it in reading order. Click a line to choose it,
// ⇧-click to add or drop one, or drag a box to choose the lines it touches. ⌘C copies the chosen text while
// the tool is on; Esc clears the choice, then leaves the tool. The image itself is never changed.
(() => {
  'use strict';
  const root = typeof globalThis !== 'undefined' ? globalThis : window;
  const byId = id => document.getElementById(id);
  const editorState = () => (typeof officekitScreenshot === 'undefined' ? null : officekitScreenshot);
  // A press that travels at most this many screen pixels is a click, not a box.
  const CLICK_TRAVEL = 4;
  const HINTS = {
    none: 'Click lines or drag a box to choose · otherwise all text is copied',
    some: '⇧-click adds or drops a line · Esc clears the choice',
  };

  const state = { active: false, busy: false, token: 0, result: null, chosen: new Set(), source: null, drag: null };

  const client = () => root.officekitImageText;
  // Clears any passing message, so the dock shows modeHint() (the editor asks for it while the tool is on).
  function refreshDock() { root.officekitShowScreenshotHint?.(null); }
  // What the dock says while Copy text is on; null when it is off.
  function modeHint() {
    if (!state.active) return null;
    if (!state.result) return 'Reading text…';
    const total = state.result.lines.length, count = state.chosen.size;
    if (!total) return 'No text found in this image.';
    return count ? `${count} of ${client().lineCount(total)} chosen` : `All ${client().lineCount(total)}`;
  }
  root.officekitScreenshotModeHint = modeHint;
  // What the strip names while the tool is on; null when it is off.
  root.officekitScreenshotModeName = () => (state.active ? 'Copy text' : null);
  let paintFrame = 0;

  // ---- geometry ----
  // Image pixels of the read image for a point on screen; null outside the image.
  function imagePoint(clientX, clientY) {
    const image = byId('screenshot-canvas');
    if (!image || !state.result) return null;
    const box = image.getBoundingClientRect();
    if (!box.width || !box.height || clientX < box.left || clientX > box.right || clientY < box.top || clientY > box.bottom) return null;
    return { x: (clientX - box.left) / box.width * state.result.width, y: (clientY - box.top) / box.height * state.result.height };
  }
  function lineAt(point) {
    if (!point) return -1;
    return state.result.lines.findIndex(line => point.x >= line.x && point.x <= line.x + line.width && point.y >= line.y && point.y <= line.y + line.height);
  }
  function linesIn(a, b) {
    const left = Math.min(a.x, b.x), right = Math.max(a.x, b.x), top = Math.min(a.y, b.y), bottom = Math.max(a.y, b.y);
    const found = [];
    state.result.lines.forEach((line, index) => {
      if (line.x < right && line.x + line.width > left && line.y < bottom && line.y + line.height > top) found.push(index);
    });
    return found;
  }

  // ---- overlay: outlines every line, fills the chosen ones, shows the drag box ----
  function overlay() {
    let canvas = byId('screenshot-text-overlay');
    const stage = byId('screenshot-canvas-stage');
    if (!canvas && stage) {
      canvas = document.createElement('canvas');
      canvas.id = 'screenshot-text-overlay';
      canvas.setAttribute('aria-hidden', 'true');
      canvas.style.cssText = 'position:absolute;pointer-events:none;z-index:5;';
      stage.append(canvas);
    }
    return canvas;
  }
  function placeOverlay() {
    const canvas = byId('screenshot-text-overlay'), image = byId('screenshot-canvas'), stage = byId('screenshot-canvas-stage');
    if (!canvas || !image || !stage) return;
    const box = image.getBoundingClientRect(), frame = stage.getBoundingClientRect();
    canvas.style.left = `${box.left - frame.left + stage.scrollLeft}px`;
    canvas.style.top = `${box.top - frame.top + stage.scrollTop}px`;
    canvas.style.width = `${box.width}px`;
    canvas.style.height = `${box.height}px`;
  }
  // The theme's accent (it follows Glass and dark mode); the fallback is the light theme's.
  function accentColour() {
    const value = root.getComputedStyle?.(document.documentElement).getPropertyValue('--ok-accent').trim();
    return value || 'rgb(47 111 223)';
  }

  // At most one paint a frame: a drag moves the pointer far more often than the screen refreshes.
  function drawOverlay() {
    if (typeof root.requestAnimationFrame !== 'function') { paintOverlay(); return; }
    if (!paintFrame) paintFrame = root.requestAnimationFrame(() => { paintFrame = 0; paintOverlay(); });
  }
  function paintOverlay() {
    const canvas = overlay();
    if (!canvas || !state.result) return;
    // Resizing a canvas reallocates it, so only when the image read is a different size.
    if (canvas.width !== state.result.width) canvas.width = state.result.width;
    if (canvas.height !== state.result.height) canvas.height = state.result.height;
    const context = canvas.getContext('2d');
    context.clearRect(0, 0, canvas.width, canvas.height);
    const unit = Math.max(1, Math.round(Math.max(canvas.width, canvas.height) / 800));
    const accent = accentColour();
    const tint = share => `color-mix(in srgb, ${accent} ${share}%, transparent)`;
    state.result.lines.forEach((line, index) => {
      const on = state.chosen.has(index);
      context.fillStyle = on ? tint(28) : tint(9);
      context.fillRect(line.x, line.y, line.width, line.height);
      context.lineWidth = on ? 1.5 * unit : unit;
      context.strokeStyle = on ? accent : tint(45);
      context.strokeRect(line.x, line.y, line.width, line.height);
    });
    if (state.drag?.moved) {
      const { start, end } = state.drag;
      context.setLineDash([4 * unit, 3 * unit]);
      context.lineWidth = unit;
      context.strokeStyle = accent;
      context.strokeRect(Math.min(start.x, end.x), Math.min(start.y, end.y), Math.abs(end.x - start.x), Math.abs(end.y - start.y));
      context.setLineDash([]);
    }
    canvas.hidden = false;
    placeOverlay();
  }
  function hideOverlay() { const canvas = byId('screenshot-text-overlay'); if (canvas) canvas.hidden = true; }

  // ---- chrome: rail, strip, dock ----
  function chrome(on) {
    byId('screenshot-tool-copy-text')?.setAttribute('aria-pressed', String(on));
    // Only Copy text looks pressed while it is on; the drawing tool it set aside is pressed again after.
    const rail = byId('screenshot-toolbar');
    if (rail) for (const tool of rail.querySelectorAll('.screenshot-tool')) {
      if (tool.id === 'screenshot-tool-copy-text') continue;
      if (on && tool.getAttribute('aria-pressed') === 'true') { tool.dataset.textPressed = '1'; tool.setAttribute('aria-pressed', 'false'); }
      else if (!on && tool.dataset.textPressed) { delete tool.dataset.textPressed; tool.setAttribute('aria-pressed', 'true'); }
    }
    const bar = byId('screenshot-options-bar');
    if (bar) for (const child of bar.children) {
      if (child.id === 'screenshot-tool-description' || child.id === 'screenshot-tool-hint') continue;
      if (child.id === 'screenshot-strip-text') child.hidden = !on;
      else if (on) child.dataset.textHidden = child.hidden ? '1' : '0', child.hidden = true;
      else if (child.dataset.textHidden !== undefined) { child.hidden = child.dataset.textHidden === '1'; delete child.dataset.textHidden; }
    }
    const description = byId('screenshot-tool-description');
    if (on && description) description.textContent = 'Copy text';
    const toolHint = byId('screenshot-tool-hint');
    if (on && toolHint) toolHint.textContent = '';
    const group = byId('screenshot-text-actions');
    if (group) group.hidden = !on;
    // One primary action at a time: while Copy text is on, Save steps down to an outline button.
    const save = byId('screenshot-export-button');
    save?.classList.toggle('btn-primary', !on);
    save?.classList.toggle('btn-outline', on);
    // The redesigned window (ui/wire/screenshot.js) fills a primary button by the class `primary`.
    save?.classList.toggle('primary', !on);
    if (!on) root.officekitRefreshScreenshotObjectSelection?.();
  }
  function syncChoice() {
    const count = state.chosen.size, total = state.result?.lines.length || 0;
    const button = byId('screenshot-copy-text-button');
    if (button) {
      button.textContent = count ? `Copy ${client().lineCount(count)}` : 'Copy text';
      button.disabled = !total || state.busy;
    }
    const summary = byId('screenshot-text-summary');
    if (summary) { summary.textContent = state.result ? client().summary(state.result) : 'Reading text…'; summary.hidden = !total && !state.busy && !state.result; }
    const hint = byId('screenshot-text-hint');
    if (hint) hint.textContent = !total ? '' : count ? HINTS.some : HINTS.none;
    // Only while on: after a failed read the dock shows the failure, which this must not clear.
    if (state.active) refreshDock();
    drawOverlay();
  }

  // ---- read, choose, copy ----
  async function activate() {
    const editor = editorState();
    if (state.busy || state.active || !editor?.bitmap || !client()) return;
    root.officekitCancelScreenshotCrop?.();
    if (root.officekitScreenshotRemoveBackground?.state?.active) root.officekitScreenshotRemoveBackground.deactivate();
    state.busy = true;
    const token = ++state.token;
    state.active = true;
    state.result = null;
    state.chosen = new Set();
    state.source = { original: editor.original, operations: editor.operations };
    chrome(true);
    syncChoice();
    try {
      const blob = await root.officekitScreenshotCurrentImage();
      const result = await client().readImageText(blob);
      if (token !== state.token || !state.active) return;
      state.result = result;
    } catch (error) {
      if (token !== state.token) return;
      const message = error?.message || client().FAILED;
      deactivate();
      root.officekitScreenshotStatus?.(message, 6000);
    } finally {
      if (token === state.token) { state.busy = false; syncChoice(); }
    }
  }

  function deactivate() {
    state.token += 1;
    state.active = false;
    state.busy = false;
    state.result = null;
    state.chosen = new Set();
    state.source = null;
    state.drag = null;
    hideOverlay();
    chrome(false);
    refreshDock();
  }

  // The image changed under the tool (an undo, a new image): what was read no longer matches it.
  function stale() {
    const editor = editorState();
    return !editor?.bitmap || !state.source || editor.original !== state.source.original || editor.operations !== state.source.operations;
  }

  async function copy() {
    if (!state.active || state.busy || !state.result?.lines.length) return;
    if (stale()) { deactivate(); await activate(); return; }
    const text = client().chosenText(state.result, state.chosen);
    const count = state.chosen.size || state.result.lines.length;
    try {
      if (typeof root.officekitCopyResultText !== 'function') throw new Error('Clipboard access failed.');
      await root.officekitCopyResultText(text);
      root.officekitScreenshotStatus?.(`Copied ${client().lineCount(count)} of text`, 4000);
    } catch (error) {
      root.officekitScreenshotStatus?.(error?.message || 'Clipboard access failed.', 6000);
    }
  }

  function choose(indexes, add) {
    if (!add) state.chosen = new Set(indexes);
    else for (const index of indexes) { if (state.chosen.has(index)) state.chosen.delete(index); else state.chosen.add(index); }
    syncChoice();
  }

  function pointerDown(event) {
    if (!state.active || event.button !== 0) return;
    event.preventDefault();
    event.stopPropagation();
    const point = imagePoint(event.clientX, event.clientY);
    if (!state.result || !point) return;
    state.drag = { start: point, end: point, x: event.clientX, y: event.clientY, add: event.shiftKey, moved: false };
    event.target.setPointerCapture?.(event.pointerId);
  }
  function pointerMove(event) {
    if (!state.drag) return;
    const image = byId('screenshot-canvas')?.getBoundingClientRect();
    if (!image || !state.result) return;
    const x = Math.min(image.right, Math.max(image.left, event.clientX)), y = Math.min(image.bottom, Math.max(image.top, event.clientY));
    state.drag.end = imagePoint(x, y) || state.drag.end;
    if (Math.hypot(event.clientX - state.drag.x, event.clientY - state.drag.y) > CLICK_TRAVEL) state.drag.moved = true;
    if (state.drag.moved) drawOverlay();
  }
  function pointerUp(event) {
    const drag = state.drag;
    if (!drag) return;
    state.drag = null;
    if (drag.moved) return choose(linesIn(drag.start, drag.end), drag.add);
    const index = lineAt(drag.start);
    if (index < 0) { if (!drag.add) choose([], false); return; }
    if (drag.add) return choose([index], true);
    // A plain click on the only chosen line clears the choice; on any other line it chooses just that one.
    choose(state.chosen.size === 1 && state.chosen.has(index) ? [] : [index], false);
  }

  function visible() { return !byId('tab-screenshot')?.classList.contains('hidden'); }

  function bind() {
    const button = byId('screenshot-tool-copy-text');
    if (!button) return;
    button.addEventListener('click', () => { if (state.active) deactivate(); else void activate(); });
    byId('screenshot-copy-text-button')?.addEventListener('click', () => void copy());
    // Capture phase, so the editor's own tools never see the press while Copy text is on.
    const stage = byId('screenshot-canvas-stage');
    stage?.addEventListener('pointerdown', pointerDown, true);
    stage?.addEventListener('pointermove', pointerMove, true);
    stage?.addEventListener('pointerup', pointerUp, true);
    stage?.addEventListener('pointercancel', () => { state.drag = null; if (state.active) drawOverlay(); }, true);
    // Choosing another tool ends Copy text through officekitScreenshotSetTool (index.html) and Remove background's
    // activate; opening a picker in the rail ends it here.
    byId('screenshot-toolbar')?.addEventListener('click', event => {
      if (state.active && event.target.closest('#screenshot-shape-picker summary, #screenshot-stamp-picker summary')) deactivate();
    }, true);
    document.addEventListener('keydown', event => {
      if (!visible()) return;
      const active = document.activeElement;
      const editable = Boolean(active?.isContentEditable || ['INPUT', 'TEXTAREA', 'SELECT'].includes(active?.tagName));
      if (editable) return;
      if (state.active && event.key === 'Escape') {
        event.preventDefault();
        event.stopImmediatePropagation();
        if (state.chosen.size) choose([], false); else deactivate();
        return;
      }
      const key = event.key.toLowerCase();
      if (state.active && key === 'c' && (event.metaKey || event.ctrlKey) && !event.altKey && !event.shiftKey && !root.getSelection?.()?.toString()) {
        event.preventDefault();
        event.stopImmediatePropagation();
        void copy();
        return;
      }
      if (key === 'g' && !event.metaKey && !event.ctrlKey && !event.altKey && !event.shiftKey && editorState()?.bitmap) {
        event.preventDefault();
        event.stopImmediatePropagation();
        if (state.active) deactivate(); else void activate();
      }
    }, true);
    document.addEventListener('officekit:tab-shown', () => { if (state.active && !visible()) deactivate(); });
    if (typeof root.ResizeObserver === 'function') {
      const observer = new root.ResizeObserver(() => { if (state.active) placeOverlay(); });
      const image = byId('screenshot-canvas');
      if (image) observer.observe(image);
      if (stage) observer.observe(stage);
    }
    stage?.addEventListener('scroll', () => { if (state.active) placeOverlay(); }, { passive: true });
    new MutationObserver(() => { if (state.active && !editorState()?.bitmap) deactivate(); }).observe(byId('screenshot-editor-shell') || document.body, { attributes: true, attributeFilter: ['hidden'] });
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', bind, { once: true });
  else bind();
  root.officekitScreenshotCopyText = { activate, deactivate, copy, choose, state, lineAt, linesIn };
})();
