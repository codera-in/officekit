// Screenshot editor: Frame (approved mock, 2026-12-12).
//
// A gradient backdrop around the whole image, with padding, round corners and a soft shadow. The frame is a
// setting of the open image, not a mark (each change to it is still one undo step, owner decision 2026-12-29): the canvas keeps the screenshot's own pixels, so every mark, crop and rotate
// keeps its coordinates, and a backdrop element behind the canvas previews the frame. Copy and Save send it to the
// engine as the last operation ({ type: 'frame', ... }, officekit/engines/engine_screenshot_editor.py).
// None removes the frame. The last choice is remembered and applied when the Frame tool is opened on the next image.
(() => {
  'use strict';
  const root = globalThis;
  const byId = id => document.getElementById(id);
  // officekitScreenshot is a top-level binding in index.html, shared by every classic script but not a window property.
  const editorState = () => (typeof officekitScreenshot === 'undefined' ? null : officekitScreenshot);

  // The engine's presets, as CSS for the swatches and the preview. Keep in step with FRAME_PRESETS in the engine.
  const PRESETS = [
    ['none', 'None', null],
    ['sunset', 'Sunset', 'linear-gradient(135deg, #FF9A8B, #FF6A88 55%, #FF99AC)'],
    ['ocean', 'Ocean', 'linear-gradient(135deg, #2193B0, #6DD5ED)'],
    ['mint', 'Mint', 'linear-gradient(135deg, #43E97B, #38F9D7)'],
    ['amber', 'Amber', 'linear-gradient(135deg, #F7971E, #FFD200)'],
    ['sky', 'Sky', 'linear-gradient(135deg, #A1C4FD, #C2E9FB)'],
    ['peach', 'Peach', 'linear-gradient(135deg, #FFECD2, #FCB69F)'],
    ['graphite', 'Graphite', 'linear-gradient(135deg, #232526, #414345)'],
    ['dusk', 'Dusk', 'linear-gradient(135deg, #667EEA, #764BA2)'],
  ];
  const GRADIENTS = Object.fromEntries(PRESETS.filter(([, , css]) => css).map(([id, , css]) => [id, css]));
  const PADDING_SHARE = { S: 0.06, M: 0.1, L: 0.16 };
  const CORNERS = [0, 12, 24];
  const CORNER_REFERENCE_SIDE = 1440;
  const NONE_SWATCH = 'repeating-conic-gradient(#D0D5DD 0 25%, #FFFFFF 0 50%) 0 0 / 8px 8px';
  const STORAGE_KEY = 'officekit.screenshot.frame';
  const DEFAULTS = Object.freeze({ preset: 'ocean', padding: 'M', corners: 12, shadow: true });

  function clean(value) {
    const source = value && typeof value === 'object' ? value : {};
    return {
      preset: source.preset === 'none' || Object.hasOwn(GRADIENTS, source.preset) ? source.preset : DEFAULTS.preset,
      padding: Object.hasOwn(PADDING_SHARE, source.padding) ? source.padding : DEFAULTS.padding,
      corners: CORNERS.includes(source.corners) ? source.corners : DEFAULTS.corners,
      shadow: typeof source.shadow === 'boolean' ? source.shadow : DEFAULTS.shadow,
    };
  }
  // The remembered choice is a per-viewer convenience: storage can be missing or refuse, and the editor still works.
  function remembered() {
    try { return clean(JSON.parse(root.localStorage?.getItem(STORAGE_KEY) || 'null')); } catch { return clean(null); }
  }
  function remember(settings) {
    try { root.localStorage?.setItem(STORAGE_KEY, JSON.stringify(settings)); } catch { /* storage refused: not remembered */ }
  }
  // `settings` is what the strip shows (undo and redo change it); `kept` is the last choice the person made.
  let settings = remembered(), kept = settings;

  // Pixel geometry, the same rules as the engine: padding is a share of the longer side; corners are 1x points.
  function padding(share, width, height) { return Math.round(PADDING_SHARE[share] * Math.max(width, height)); }
  function cornerRadius(corners, width, height) {
    const scale = Math.max(1, Math.max(width, height) / CORNER_REFERENCE_SIDE);
    return Math.min(Math.round(corners * scale), Math.floor(Math.min(width, height) / 2));
  }
  function framedSize(frame, width, height) {
    const pad = padding(frame.padding, width, height);
    return { width: width + 2 * pad, height: height + 2 * pad };
  }

  // The operation Copy and Save append, or null without a frame.
  function frameOperation() {
    const frame = editorState()?.frame;
    if (!frame || frame.preset === 'none') return null;
    return { type: 'frame', preset: frame.preset, padding: frame.padding, corners: frame.corners, shadow: frame.shadow };
  }

  // ---- preview: a backdrop behind the canvas, sized from the canvas as it is shown ----
  function backdrop() {
    let node = byId('screenshot-frame-backdrop');
    const stage = byId('screenshot-canvas-stage');
    if (!node && stage) {
      node = document.createElement('div');
      node.id = 'screenshot-frame-backdrop';
      node.setAttribute('aria-hidden', 'true');
      Object.assign(node.style, { position: 'absolute', pointerEvents: 'none', zIndex: '-1' });
      stage.append(node);
    }
    return node;
  }
  function place() {
    const editor = editorState(), canvas = byId('screenshot-canvas'), stage = byId('screenshot-canvas-stage');
    if (!canvas || !stage) return;
    const frame = editor?.bitmap ? frameOperation() : null;
    if (!frame) {
      const node = byId('screenshot-frame-backdrop');
      if (node) node.hidden = true;
      Object.assign(canvas.style, { borderRadius: '', boxShadow: '', backgroundColor: '', borderColor: '' });
      Object.assign(stage.style, { padding: '', isolation: '' });
      return;
    }
    // Room for the backdrop in the fitted view: enough for the padding at any canvas shape the stage allows.
    const share = PADDING_SHARE[frame.padding];
    const room = 16 + Math.ceil(share / (1 + 2 * share) * Math.max(stage.clientWidth || 0, stage.clientHeight || 0));
    // The stage becomes its own stacking context, so the backdrop (z-index -1) paints over its background, under the canvas.
    // Written only when it changes: a new padding resizes the observed stage, which calls place() again.
    if (stage.style.padding !== `${room}px`) stage.style.padding = `${room}px`;
    if (stage.style.isolation !== 'isolate') stage.style.isolation = 'isolate';
    const box = canvas.getBoundingClientRect(), frameBox = stage.getBoundingClientRect();
    const left = box.left - frameBox.left - (stage.clientLeft || 0) + (stage.scrollLeft || 0);
    const top = box.top - frameBox.top - (stage.clientTop || 0) + (stage.scrollTop || 0);
    const scale = editor.width ? box.width / editor.width : 1;
    const pad = padding(frame.padding, box.width, box.height);
    const node = backdrop();
    Object.assign(node.style, {
      left: `${left - pad}px`, top: `${top - pad}px`, width: `${box.width + 2 * pad}px`, height: `${box.height + 2 * pad}px`,
      background: GRADIENTS[frame.preset], borderRadius: '4px',
    });
    node.hidden = false;
    // The canvas's own white panel and outline would show through a transparent capture's clear edges, which the
    // saved file fills with the gradient, so they step aside while a frame shows.
    Object.assign(canvas.style, {
      backgroundColor: 'transparent', borderColor: 'transparent',
      borderRadius: `${cornerRadius(frame.corners, editor.width || box.width, editor.height || box.height) * scale}px`,
      boxShadow: frame.shadow ? `0 ${Math.round(pad * 0.12)}px ${Math.round(pad * 0.6)}px rgb(0 0 0 / 35%)` : 'none',
    });
  }

  // ---- strip: swatches, padding, corners, shadow ----
  function buildSwatches() {
    const container = byId('screenshot-frame-swatches');
    if (!container?.replaceChildren || container.dataset.built) return;
    container.dataset.built = 'true';
    container.replaceChildren(...PRESETS.map(([id, label, css]) => {
      const swatch = document.createElement('button');
      swatch.type = 'button';
      swatch.className = 'ok-swatch';
      swatch.setAttribute('role', 'radio');
      swatch.setAttribute('aria-checked', 'false');
      swatch.setAttribute('aria-label', id === 'none' ? 'No frame' : `${label} frame`);
      swatch.title = id === 'none' ? 'None (no frame)' : label;
      swatch.dataset.framePreset = id;
      swatch.style.background = css || NONE_SWATCH;
      swatch.addEventListener('click', () => choose({ preset: id }));
      return swatch;
    }));
  }
  function render() {
    const editor = editorState();
    const current = editor?.frame || { ...settings, preset: 'none' };
    for (const swatch of document.querySelectorAll('[data-frame-preset]')) {
      swatch.setAttribute('aria-checked', String(swatch.dataset.framePreset === current.preset));
    }
    for (const button of document.querySelectorAll('[data-frame-padding]')) {
      button.setAttribute('aria-pressed', String(button.dataset.framePadding === settings.padding));
    }
    for (const button of document.querySelectorAll('[data-frame-corners]')) {
      button.setAttribute('aria-pressed', String(Number(button.dataset.frameCorners) === settings.corners));
    }
    const shadow = byId('screenshot-frame-shadow');
    if (shadow) shadow.checked = settings.shadow;
    // The file bar reads the saved size while a frame is on: "1440 × 900 · framed 1584 × 1044".
    const dimensions = byId('screenshot-dimensions');
    if (dimensions && editor?.bitmap && editor.width && editor.height) {
      const frame = frameOperation();
      const size = frame ? framedSize(frame, editor.width, editor.height) : null;
      dimensions.textContent = size ? `${editor.width} × ${editor.height} · framed ${size.width} × ${size.height}` : `${editor.width} × ${editor.height}`;
    }
    place();
  }

  // Puts a frame (or none) on the image. A saved file made before it is now out of date. The image is not drawn again,
  // so the Undo and Redo buttons, which its render sets, are set here.
  function put(editor, frame) {
    editor.frame = frame;
    const undo = byId('screenshot-undo-button'), redo = byId('screenshot-redo-button');
    if (undo) undo.disabled = !editor.undo.length;
    if (redo) redo.disabled = !editor.redo.length;
    editor.lastExport = null;
    if (editor.exportUrl) { URL.revokeObjectURL(editor.exportUrl); editor.exportUrl = null; }
    const download = byId('screenshot-download-link');
    if (download) { download.removeAttribute('href'); download.hidden = true; }
    render();
  }

  // Each change the person makes to the frame is one undo step; choosing what is already chosen is none.
  function choose(patch) {
    const editor = editorState();
    if (!editor?.bitmap) return;
    // With no frame on the image (it was undone), a change of padding, corners or shadow starts from the last preset chosen.
    settings = clean({ ...settings, ...(editor.frame ? {} : { preset: kept.preset }), ...patch });
    kept = settings;
    remember(settings);
    const before = editor.frame ?? null, frame = settings.preset === 'none' ? null : { ...settings };
    if (JSON.stringify(before) !== JSON.stringify(frame)) {
      if (editor.undo.length >= 20) editor.undo.shift();
      editor.undo.push({ framed: true, frame: before });
      editor.redo = [];
    }
    put(editor, frame);
    root.officekitShowScreenshotHint?.(editor.frame ? `${PRESETS.find(([id]) => id === editor.frame.preset)[1]} frame` : 'No frame');
  }

  // Undo and redo put back the frame as it was, and the strip shows its settings. The remembered choice is left alone.
  function restore(frame) {
    const editor = editorState();
    if (!editor?.bitmap) return;
    settings = frame ? clean(frame) : { ...settings, preset: 'none' };
    put(editor, frame ? { ...frame } : null);
  }

  // Opening the Frame tool on an image without a frame applies the remembered one (None leaves it off). A frame that was
  // just undone stays off, and Redo can still bring it back.
  function open() {
    const editor = editorState();
    if (!editor?.bitmap) return;
    if (!editor.frame && kept.preset !== 'none' && !editor.redo.at(-1)?.framed) choose(kept);
    else render();
  }

  // A new image, or a cleared editor, starts without a frame.
  function reset() {
    const editor = editorState();
    if (editor) editor.frame = null;
    settings = kept;
    render();
  }

  function bind() {
    buildSwatches();
    document.querySelectorAll('[data-frame-padding]').forEach(button => button.addEventListener('click', () => choose({ padding: button.dataset.framePadding })));
    document.querySelectorAll('[data-frame-corners]').forEach(button => button.addEventListener('click', () => choose({ corners: Number(button.dataset.frameCorners) })));
    byId('screenshot-frame-shadow')?.addEventListener('change', () => choose({ shadow: Boolean(byId('screenshot-frame-shadow').checked) }));
    render();
  }

  Object.assign(root, {
    officekitScreenshotFrameOperation: frameOperation,
    officekitPlaceScreenshotFrame: place,
    officekitRenderScreenshotFrame: render,
    officekitOpenScreenshotFrame: open,
    officekitResetScreenshotFrame: reset,
    officekitChooseScreenshotFrame: choose,
    officekitRestoreScreenshotFrame: restore,
    officekitScreenshotFramePresets: PRESETS.map(([id, label]) => ({ id, label })),
    officekitScreenshotFramedSize: framedSize,
    officekitScreenshotFrameCornerRadius: cornerRadius,
  });
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', bind, { once: true });
  else bind();
})();
