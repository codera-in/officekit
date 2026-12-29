// Screenshot editor: Remove background (UI item 7).
//
// Last tool in the rail, shortcut Shift+R. Choosing it finds the foreground subjects of the current image
// with Apple Vision on this Mac (src-tauri/src/remove_background.rs: no download, no upload). Click a subject
// to keep or drop it, pick None, White or a colour for the background, then Remove background. The result
// replaces the working image as ONE undoable step (officekitStepScreenshotHistory in index.html).
// Saving as PNG keeps the transparency; JPEG uses the chosen colour because the cut-out is already flat.
(() => {
  'use strict';
  const root = typeof globalThis !== 'undefined' ? globalThis : window;
  const byId = id => document.getElementById(id);
  const invoke = () => root.__TAURI__?.core?.invoke;
  // officekitScreenshot is a top-level binding in index.html, shared by every classic script but not a window property.
  const editorState = () => (typeof officekitScreenshot === 'undefined' ? null : officekitScreenshot);
  // The editor's own limit, matching the engine and the native side.
  const MAX_IMAGE_BYTES = 64 * 1024 * 1024;
  const FILL_PATTERN = /^#[0-9a-f]{6}$/i;
  const HINT_MS = 3_600_000;
  // A "subject" covering at least this share of the image is the whole screenshot (Vision lifts a UI screenshot as one
  // subject, with ragged half-clear edges). Then Panel is the tool that keeps one card or window.
  const SCREENSHOT_SUBJECT_SHARE = 0.9;

  const state = { active: false, busy: false, available: false, subjects: [], kept: new Set(), labels: null, labelWidth: 0, labelHeight: 0, fill: 'none', colour: '#287bdd', source: null, token: 0 };

  function toBase64(blob) {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onerror = () => reject(new Error('That image could not be read.'));
      reader.onload = () => resolve(String(reader.result).split(',')[1] || '');
      reader.readAsDataURL(blob);
    });
  }
  function fromBase64(text, type) {
    const binary = atob(text);
    const bytes = new Uint8Array(binary.length);
    for (let index = 0; index < binary.length; index += 1) bytes[index] = binary.charCodeAt(index);
    return new Blob([bytes], { type });
  }

  function say(message, ms = HINT_MS) { root.officekitShowScreenshotHint?.(message, ms); }
  function quiet() { root.officekitShowScreenshotHint?.(null); }

  // The image as the editor shows it now, rendered fresh by the editor. The last saved file is not reused: it can
  // carry the frame or JPEG/WebP loss, which would then be baked into the working image.
  async function currentImage() {
    if (typeof root.officekitScreenshotCurrentImage !== 'function') throw new Error('Choose an image first.');
    return root.officekitScreenshotCurrentImage();
  }

  // ---- overlay: dims what will be removed, tints what is kept ----
  function overlay() {
    let canvas = byId('screenshot-subject-overlay');
    const stage = byId('screenshot-canvas-stage');
    if (!canvas && stage) {
      canvas = document.createElement('canvas');
      canvas.id = 'screenshot-subject-overlay';
      canvas.setAttribute('aria-hidden', 'true');
      canvas.style.cssText = 'position:absolute;pointer-events:none;z-index:5;';
      stage.append(canvas);
    }
    return canvas;
  }
  function placeOverlay() {
    const canvas = overlay(), image = byId('screenshot-canvas'), stage = byId('screenshot-canvas-stage');
    if (!canvas || !image || !stage) return;
    const box = image.getBoundingClientRect(), frame = stage.getBoundingClientRect();
    canvas.style.left = `${box.left - frame.left + stage.scrollLeft}px`;
    canvas.style.top = `${box.top - frame.top + stage.scrollTop}px`;
    canvas.style.width = `${box.width}px`;
    canvas.style.height = `${box.height}px`;
  }
  function drawOverlay() {
    const canvas = overlay();
    if (!canvas || !state.labels) return;
    canvas.width = state.labelWidth;
    canvas.height = state.labelHeight;
    const context = canvas.getContext('2d');
    const pixels = context.createImageData(state.labelWidth, state.labelHeight);
    for (let index = 0; index < state.labels.length; index += 1) {
      const id = state.labels[index];
      const offset = index * 4;
      if (id && state.kept.has(id)) { pixels.data[offset] = 40; pixels.data[offset + 1] = 123; pixels.data[offset + 2] = 221; pixels.data[offset + 3] = 46; }
      else { pixels.data[offset] = 12; pixels.data[offset + 1] = 18; pixels.data[offset + 2] = 28; pixels.data[offset + 3] = 160; }
    }
    context.putImageData(pixels, 0, 0);
    canvas.hidden = false;
    placeOverlay();
  }
  function hideOverlay() { const canvas = byId('screenshot-subject-overlay'); if (canvas) canvas.hidden = true; }

  // ---- chrome: rail state, strip, dock ----
  function chrome(on) {
    const button = byId('screenshot-tool-remove-bg');
    button?.setAttribute('aria-pressed', String(on));
    const bar = byId('screenshot-options-bar');
    if (bar) for (const child of bar.children) {
      if (child.id === 'screenshot-tool-description' || child.id === 'screenshot-tool-hint') continue;
      if (child.id === 'screenshot-strip-background') child.hidden = !on;
      else if (on) child.dataset.rbgHidden = child.hidden ? '1' : '0', child.hidden = true;
      else if (child.dataset.rbgHidden !== undefined) { child.hidden = child.dataset.rbgHidden === '1'; delete child.dataset.rbgHidden; }
    }
    const description = byId('screenshot-tool-description');
    if (on && description) description.textContent = 'Remove background';
    byId('screenshot-subject-actions').hidden = !on;
    for (const id of ['screenshot-copy-button', 'screenshot-save-group']) { const node = byId(id); if (node) node.hidden = on; }
    if (!on) { root.officekitRefreshScreenshotObjectSelection?.(); }
  }
  function syncFillButtons() {
    for (const button of document.querySelectorAll('[data-rbg-fill]')) {
      const value = button.dataset.rbgFill;
      const pressed = value === 'custom' ? !['none', '#FFFFFF'].includes(state.fill) : state.fill === value;
      button.setAttribute('aria-pressed', String(pressed));
    }
    const label = byId('screenshot-rbg-colour')?.closest('label');
    if (label) label.hidden = ['none', '#FFFFFF'].includes(state.fill);
  }
  function summary() {
    const count = state.subjects.length;
    const kept = state.kept.size;
    return count === 1 ? '1 subject found · Remove background keeps it'
      : `${count} subjects found, ${kept} kept · click a subject to keep or drop it`;
  }

  async function activate() {
    const editor = editorState();
    if (!state.available || state.busy || state.active || !editor?.bitmap) return;
    root.officekitCancelScreenshotCrop?.();
    if (root.officekitScreenshotCopyText?.state?.active) root.officekitScreenshotCopyText.deactivate();
    state.busy = true;
    const token = ++state.token;
    state.active = true;
    chrome(true);
    say('Finding subjects…');
    try {
      const blob = await currentImage();
      if (blob.size < 1 || blob.size > MAX_IMAGE_BYTES) throw new Error('Choose an image up to 64 MB.');
      const analysis = await invoke()('remove_background_analyze', { image: await toBase64(blob) });
      if (token !== state.token || !state.active) return;
      const labels = fromBase64(analysis.labels, 'application/octet-stream');
      state.labels = new Uint8Array(await labels.arrayBuffer());
      state.labelWidth = analysis.labelWidth;
      state.labelHeight = analysis.labelHeight;
      if (state.labels.length !== state.labelWidth * state.labelHeight || !Array.isArray(analysis.subjects) || !analysis.subjects.length) throw new Error('No subject found.');
      if (subjectShare(state.labels) >= SCREENSHOT_SUBJECT_SHARE) {
        deactivate();
        root.officekitScreenshotChoosePanel?.(true);
        root.officekitScreenshotStatus?.('This looks like a screenshot, not a photo · Panel is on: click the card or window to keep', 8000);
        return;
      }
      state.subjects = analysis.subjects;
      state.kept = new Set(analysis.subjects);
      state.source = blob;
      syncFillButtons();
      drawOverlay();
      say(summary());
    } catch (error) {
      if (token === state.token) { deactivate(); root.officekitScreenshotStatus?.(typeof error === 'string' ? error : (error?.message || 'The background could not be removed. Your image is unchanged.'), 6000); }
    } finally {
      if (token === state.token) state.busy = false;
    }
  }

  // The share of the subject map that the largest single subject covers. Several subjects are a photo to choose from.
  function subjectShare(labels) {
    if (!labels?.length) return 0;
    const sizes = new Map();
    for (const label of labels) if (label) sizes.set(label, (sizes.get(label) || 0) + 1);
    return Math.max(0, ...sizes.values()) / labels.length;
  }

  function deactivate() {
    state.token += 1;
    state.active = false;
    state.busy = false;
    state.labels = null;
    state.subjects = [];
    state.kept = new Set();
    state.source = null;
    hideOverlay();
    chrome(false);
    quiet();
  }

  function toggleAt(event) {
    const image = byId('screenshot-canvas');
    if (!image || !state.labels) return;
    const box = image.getBoundingClientRect();
    if (event.clientX < box.left || event.clientX >= box.right || event.clientY < box.top || event.clientY >= box.bottom) return;
    const x = Math.min(state.labelWidth - 1, Math.floor((event.clientX - box.left) / box.width * state.labelWidth));
    const y = Math.min(state.labelHeight - 1, Math.floor((event.clientY - box.top) / box.height * state.labelHeight));
    const id = state.labels[y * state.labelWidth + x];
    if (!id) return say('That is background. Click a subject to keep or drop it.', 4000);
    if (state.kept.has(id)) {
      if (state.kept.size === 1) return say('Keep at least one subject.', 4000);
      state.kept.delete(id);
    } else state.kept.add(id);
    drawOverlay();
    say(summary());
  }

  async function apply() {
    const editor = editorState();
    if (!state.active || state.busy || !state.source || !editor?.original) return;
    const fill = state.fill === 'none' ? 'none' : state.fill;
    if (fill !== 'none' && !FILL_PATTERN.test(fill)) return say('Choose none, white or a colour for the background.', 4000);
    state.busy = true;
    const token = state.token;
    const button = byId('screenshot-rbg-apply');
    if (button) button.disabled = true;
    say('Removing the background…');
    try {
      const result = await invoke()('remove_background_apply', { image: await toBase64(state.source), keep: [...state.kept], background: fill });
      if (token !== state.token) return;
      const cutout = fromBase64(result.image, 'image/png');
      const name = `${(editor.original.name || 'image').replace(/\.[^.]+$/, '')}-cutout.png`;
      const file = new File([cutout], name, { type: 'image/png' });
      const bitmap = await createImageBitmap(cutout);
      // One undoable step: the whole previous state (source, bitmap and marks) goes on the undo stack.
      if (editor.undo.length >= 20) editor.undo.shift();
      editor.undo.push({ snapshot: true, original: editor.original, bitmap: editor.bitmap, operations: editor.operations });
      editor.redo = [];
      editor.original = file;
      editor.bitmap = bitmap;
      editor.operations = [];
      editor.lastExport = null;
      deactivate();
      const moves = editor.historyMoves;
      await root.officekitRenderScreenshotPreview?.();
      if (editor.original !== file || editor.historyMoves !== moves) return; // undone while it was being drawn
      root.officekitScreenshotStatus?.('Background removed · Undo brings it back');
    } catch (error) {
      if (token === state.token) say(typeof error === 'string' ? error : (error?.message || 'The background could not be removed. Your image is unchanged.'), 6000);
    } finally {
      state.busy = false;
      if (button) button.disabled = false;
    }
  }

  function visible() { return !byId('tab-screenshot')?.classList.contains('hidden'); }

  async function refreshAvailability() {
    const button = byId('screenshot-tool-remove-bg');
    if (!button) return;
    let reason = 'Needs the OfficeKit app';
    state.available = false;
    if (typeof invoke() === 'function') {
      try {
        const status = await invoke()('remove_background_status');
        state.available = status?.available === true;
        reason = status?.reason || 'Needs macOS 14';
      } catch (_) { reason = 'Needs macOS 14'; }
    }
    button.disabled = !state.available;
    button.setAttribute('data-tip', state.available ? 'Remove background · ⇧R' : `Remove background · ${reason}`);
    button.setAttribute('aria-label', state.available ? 'Remove background' : `Remove background, unavailable: ${reason}`);
  }

  function bind() {
    const button = byId('screenshot-tool-remove-bg');
    if (!button) return;
    button.addEventListener('click', () => { if (state.active) deactivate(); else void activate(); });
    byId('screenshot-rbg-apply')?.addEventListener('click', () => void apply());
    byId('screenshot-rbg-cancel')?.addEventListener('click', deactivate);
    for (const choice of document.querySelectorAll('[data-rbg-fill]')) {
      choice.addEventListener('click', () => {
        const value = choice.dataset.rbgFill;
        state.fill = value === 'custom' ? (FILL_PATTERN.test(state.colour) ? state.colour.toUpperCase() : '#287BDD') : value;
        syncFillButtons();
      });
    }
    byId('screenshot-rbg-colour')?.addEventListener('input', event => {
      if (FILL_PATTERN.test(event.target.value)) { state.colour = event.target.value; state.fill = event.target.value.toUpperCase(); syncFillButtons(); }
    });
    // Clicking a subject keeps or drops it. Capture phase, so the editor's own tools never see the click.
    byId('screenshot-canvas-stage')?.addEventListener('pointerdown', event => {
      if (!state.active || event.button !== 0) return;
      event.preventDefault();
      event.stopPropagation();
      toggleAt(event);
    }, true);
    // Choosing any other tool leaves Remove background; so does Esc, a new or cleared image and leaving the tool.
    byId('screenshot-toolbar')?.addEventListener('click', event => {
      if (state.active && event.target.closest('[data-screenshot-tool], #screenshot-shape-picker summary, #screenshot-stamp-picker summary')) deactivate();
    }, true);
    document.addEventListener('keydown', event => {
      if (!visible()) return;
      const editable = root.officekitScreenshotKeysTaken(document.activeElement);
      if (state.active && event.key === 'Escape' && !editable) { event.preventDefault(); event.stopImmediatePropagation(); deactivate(); return; }
      if (event.shiftKey && !event.metaKey && !event.ctrlKey && !event.altKey && event.key.toLowerCase() === 'r' && !editable && editorState()?.bitmap) {
        event.preventDefault();
        event.stopImmediatePropagation();
        if (state.active) deactivate(); else void activate();
      }
    }, true);
    document.addEventListener('officekit:tab-shown', () => { if (state.active && !visible()) deactivate(); });
    const image = byId('screenshot-canvas');
    if (typeof root.ResizeObserver === 'function') {
      const observer = new root.ResizeObserver(() => { if (state.active) placeOverlay(); });
      if (image) observer.observe(image);
      const stage = byId('screenshot-canvas-stage');
      if (stage) observer.observe(stage);
    }
    byId('screenshot-canvas-stage')?.addEventListener('scroll', () => { if (state.active) placeOverlay(); }, { passive: true });
    // A different image (opened, pasted or cleared) ends the choice.
    new MutationObserver(() => { if (state.active && !editorState()?.bitmap) deactivate(); }).observe(byId('screenshot-editor-shell') || document.body, { attributes: true, attributeFilter: ['hidden'] });
    syncFillButtons();
    void refreshAvailability();
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', bind, { once: true });
  else bind();
  root.officekitScreenshotRemoveBackground = { activate, deactivate, apply, state, refreshAvailability, subjectShare };
})();
