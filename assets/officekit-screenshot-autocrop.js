// Screenshot editor: Auto crop (approved mock `screenshot-auto-crop`, 2026-12-12).
//
// The Auto chip, first in the Crop strip (shortcut Shift+C), finds where the content starts and sets the pending
// crop to it. Nothing is cut until Apply crop or Enter, so the box can be adjusted first. A border is what lies
// between an edge and the content and is the same along a whole line: transparent pixels (the shadow around a
// macOS window capture) or one plain colour (a solid desktop or margin). The scan runs here, on the image as it is
// now (earlier crops, rotations and marks included); nothing leaves the Mac.
//
// Panel, beside Auto (shortcut Shift+P; approved mock `screenshot-panel-crop`, 2026-12-13), keeps one card, dialog or
// window of a UI screenshot: with Panel on, a click in the Crop tool finds the panel under the pointer (its own
// background colour, followed outward until a different colour stops it) and proposes that box as the pending crop.
(() => {
  'use strict';
  const root = typeof globalThis !== 'undefined' ? globalThis : window;
  const byId = id => document.getElementById(id);
  // officekitScreenshot is a top-level binding in index.html, shared by every classic script but not a window property.
  const editorState = () => (typeof officekitScreenshot === 'undefined' ? null : officekitScreenshot);

  // A line is border when at least this share of its pixels match, so a stray cursor or a hairline does not stop it.
  const AUTO_CROP_LINE_SHARE = 0.995;
  // Largest per-channel difference from the border colour that still counts as that colour (JPEG noise, dithering).
  const AUTO_CROP_COLOUR_TOLERANCE = 12;
  // Pixels less opaque than this are border: fully clear edges and the soft shadow around a window capture.
  const AUTO_CROP_CLEAR_ALPHA = 230;
  // The scan reads at most this many pixels on the longer side; larger images are scanned scaled and the box is
  // widened to whole image pixels, so content is never cut.
  const AUTO_CROP_SCAN_SIDE = 4096;
  // The content left after trimming must be at least this many pixels on each side, as a dragged crop must.
  const AUTO_CROP_MIN_SIDE = 8;
  const HINT_MS = 8000;
  // Panel scans at most this many pixels on the longer side: the fill visits each pixel once, so this bounds the work.
  const PANEL_SCAN_SIDE = 1600;
  // Largest per-channel difference from the panel's background that still counts as that background.
  const PANEL_COLOUR_TOLERANCE = 10;
  // The panel's background is the commonest colour this many pixels around the click, so a click on text still works.
  const PANEL_SEED_RADIUS = 12;
  const PANEL_NEAR_RADIUS = 2;
  // A region spanning at least this share of the width and the height is the page itself, not a panel on it.
  const PANEL_WHOLE_SHARE = 0.97;
  // A click that travels further than this (CSS px) is a dragged crop, not a Panel click.
  const PANEL_CLICK_TRAVEL = 4;

  const state = { busy: false, token: 0, panel: false };

  // Reads one line (a row or a column) and says whether it is border for this side.
  function lineReader(data, width) {
    return function share(isRow, index, from, to, test) {
      let matched = 0;
      for (let step = from; step < to; step += 1) {
        const offset = ((isRow ? index * width + step : step * width + index)) * 4;
        if (test(data[offset], data[offset + 1], data[offset + 2], data[offset + 3])) matched += 1;
      }
      return to > from ? matched / (to - from) : 0;
    };
  }

  // The most common opaque colour along a line, to 4 bits per channel, averaged within that bucket.
  function dominantColour(data, width, isRow, index, from, to) {
    const buckets = new Map();
    for (let step = from; step < to; step += 1) {
      const offset = ((isRow ? index * width + step : step * width + index)) * 4;
      if (data[offset + 3] < AUTO_CROP_CLEAR_ALPHA) continue;
      const key = ((data[offset] >> 4) << 8) | ((data[offset + 1] >> 4) << 4) | (data[offset + 2] >> 4);
      const bucket = buckets.get(key) || { count: 0, r: 0, g: 0, b: 0 };
      bucket.count += 1; bucket.r += data[offset]; bucket.g += data[offset + 1]; bucket.b += data[offset + 2];
      buckets.set(key, bucket);
    }
    let best = null;
    for (const bucket of buckets.values()) if (!best || bucket.count > best.count) best = bucket;
    return best ? [best.r / best.count, best.g / best.count, best.b / best.count] : null;
  }

  // Decides what the outermost line of a side is made of: clear pixels, one plain colour, or content (null).
  function borderTest(data, width, share, isRow, index, from, to) {
    const clear = (r, g, b, a) => a < AUTO_CROP_CLEAR_ALPHA;
    if (share(isRow, index, from, to, clear) >= AUTO_CROP_LINE_SHARE) return { kind: 'shadow', test: clear };
    const colour = dominantColour(data, width, isRow, index, from, to);
    if (!colour) return null;
    const [cr, cg, cb] = colour, tolerance = AUTO_CROP_COLOUR_TOLERANCE;
    const plain = (r, g, b, a) => a >= AUTO_CROP_CLEAR_ALPHA && Math.abs(r - cr) <= tolerance && Math.abs(g - cg) <= tolerance && Math.abs(b - cb) <= tolerance;
    return share(isRow, index, from, to, plain) >= AUTO_CROP_LINE_SHARE ? { kind: 'border', test: plain, colour } : null;
  }

  const sameColour = (a, b) => a.every((value, channel) => Math.abs(value - b[channel]) <= AUTO_CROP_COLOUR_TOLERANCE);

  // The content box of RGBA pixels, or null when there is nothing to trim (or nothing would be left).
  // Returns { x, y, width, height, kind } where kind is 'shadow' when any side was clear, else 'border'.
  function contentBox(data, width, height) {
    if (!Number.isInteger(width) || !Number.isInteger(height) || width < 1 || height < 1) return null;
    if (!data || data.length < width * height * 4) return null;
    const share = lineReader(data, width);
    // What each side's full outer line is made of. Clear edges are always border. A plain colour counts only when
    // a neighbouring side's outer line is the same colour, because a margin wraps a corner; one flat strip of
    // content that happens to touch a single edge (a title bar, a solid panel) is not a margin.
    const outer = {
      top: borderTest(data, width, share, true, 0, 0, width),
      bottom: borderTest(data, width, share, true, height - 1, 0, width),
      left: borderTest(data, width, share, false, 0, 0, height),
      right: borderTest(data, width, share, false, width - 1, 0, height),
    };
    const neighbours = { top: ['left', 'right'], bottom: ['left', 'right'], left: ['top', 'bottom'], right: ['top', 'bottom'] };
    const accepted = {};
    for (const [name, border] of Object.entries(outer)) {
      if (!border) continue;
      if (border.kind === 'shadow' || neighbours[name].some(other => outer[other]?.kind === 'border' && sameColour(outer[other].colour, border.colour))) accepted[name] = border;
    }
    let top = 0, bottom = height, left = 0, right = width;
    const kinds = new Set();
    // Rows first across the full width, then columns between the trimmed rows.
    const sides = [
      { name: 'top', isRow: true, start: () => top, step: 1, inside: i => i < bottom, set: i => { top = i; }, from: () => 0, to: () => width },
      { name: 'bottom', isRow: true, start: () => bottom - 1, step: -1, inside: i => i >= top, set: i => { bottom = i + 1; }, from: () => 0, to: () => width },
      { name: 'left', isRow: false, start: () => left, step: 1, inside: i => i < right, set: i => { left = i; }, from: () => top, to: () => bottom },
      { name: 'right', isRow: false, start: () => right - 1, step: -1, inside: i => i >= left, set: i => { right = i + 1; }, from: () => top, to: () => bottom },
    ];
    for (const side of sides) {
      const first = side.start(), border = accepted[side.name];
      if (!side.inside(first)) break;
      if (!border) continue;
      let index = first;
      while (side.inside(index) && share(side.isRow, index, side.from(), side.to(), border.test) >= AUTO_CROP_LINE_SHARE) index += side.step;
      side.set(side.step > 0 ? index : index - side.step - 1);
      kinds.add(border.kind);
    }
    const box = { x: left, y: top, width: right - left, height: bottom - top };
    if (box.width < AUTO_CROP_MIN_SIDE || box.height < AUTO_CROP_MIN_SIDE) return null;
    if (box.x === 0 && box.y === 0 && box.width === width && box.height === height) return null;
    return { ...box, kind: kinds.has('shadow') ? 'shadow' : 'border' };
  }

  // The panel under a point of RGBA pixels: { box } or { reason: 'none' | 'whole' | 'small' }.
  function panelBox(data, width, height, px, py) {
    const found = fillPanel(data, width, height, px, py, PANEL_SEED_RADIUS);
    if (found.reason !== 'whole') return found;
    // A click just inside a panel's corner sees mostly page around it: look again, closer. Only a box of some size
    // counts, so a click on a line of the page's own text still finds nothing.
    const near = fillPanel(data, width, height, px, py, PANEL_NEAR_RADIUS);
    return near.box && Math.min(near.box.width, near.box.height) >= 2 * PANEL_SEED_RADIUS ? near : found;
  }

  function fillPanel(data, width, height, px, py, radius) {
    if (!Number.isInteger(width) || !Number.isInteger(height) || width < 1 || height < 1) return { reason: 'none' };
    if (!data || data.length < width * height * 4 || !Number.isFinite(px) || !Number.isFinite(py)) return { reason: 'none' };
    const cx = Math.max(0, Math.min(width - 1, Math.floor(px))), cy = Math.max(0, Math.min(height - 1, Math.floor(py)));
    const x0 = Math.max(0, cx - radius), x1 = Math.min(width - 1, cx + radius);
    const y0 = Math.max(0, cy - radius), y1 = Math.min(height - 1, cy + radius);
    const buckets = new Map();
    for (let y = y0; y <= y1; y += 1) for (let x = x0; x <= x1; x += 1) {
      const offset = (y * width + x) * 4;
      if (data[offset + 3] < AUTO_CROP_CLEAR_ALPHA) continue;
      const key = ((data[offset] >> 4) << 8) | ((data[offset + 1] >> 4) << 4) | (data[offset + 2] >> 4);
      const bucket = buckets.get(key) || { count: 0, r: 0, g: 0, b: 0 };
      bucket.count += 1; bucket.r += data[offset]; bucket.g += data[offset + 1]; bucket.b += data[offset + 2];
      buckets.set(key, bucket);
    }
    let best = null;
    for (const bucket of buckets.values()) if (!best || bucket.count > best.count) best = bucket;
    if (!best) return { reason: 'none' };
    const cr = best.r / best.count, cg = best.g / best.count, cb = best.b / best.count;
    const matches = index => {
      const offset = index * 4;
      return data[offset + 3] >= AUTO_CROP_CLEAR_ALPHA && Math.abs(data[offset] - cr) <= PANEL_COLOUR_TOLERANCE
        && Math.abs(data[offset + 1] - cg) <= PANEL_COLOUR_TOLERANCE && Math.abs(data[offset + 2] - cb) <= PANEL_COLOUR_TOLERANCE;
    };
    // The fill starts at the background pixel nearest the click.
    let seed = -1, nearest = Infinity;
    for (let y = y0; y <= y1; y += 1) for (let x = x0; x <= x1; x += 1) {
      const distance = (x - cx) ** 2 + (y - cy) ** 2;
      if (distance < nearest && matches(y * width + x)) { nearest = distance; seed = y * width + x; }
    }
    if (seed < 0) return { reason: 'none' };
    const seen = new Uint8Array(width * height), queue = new Int32Array(width * height);
    let head = 0, tail = 0, left = width, right = -1, top = height, bottom = -1;
    seen[seed] = 1; queue[tail++] = seed;
    while (head < tail) {
      const index = queue[head++], x = index % width, y = (index - x) / width;
      if (x < left) left = x; if (x > right) right = x; if (y < top) top = y; if (y > bottom) bottom = y;
      const next = [x > 0 ? index - 1 : -1, x < width - 1 ? index + 1 : -1, y > 0 ? index - width : -1, y < height - 1 ? index + width : -1];
      for (const neighbour of next) {
        if (neighbour >= 0 && !seen[neighbour] && matches(neighbour)) { seen[neighbour] = 1; queue[tail++] = neighbour; }
      }
    }
    const box = { x: left, y: top, width: right - left + 1, height: bottom - top + 1 };
    if (box.width >= width * PANEL_WHOLE_SHARE && box.height >= height * PANEL_WHOLE_SHARE) return { reason: 'whole' };
    if (box.width < AUTO_CROP_MIN_SIDE || box.height < AUTO_CROP_MIN_SIDE) return { reason: 'small' };
    return { box };
  }

  // A box found on a scaled scan, widened to whole image pixels so no content is cut.
  function toImageBox(box, scale, imageWidth, imageHeight) {
    if (scale >= 1) return { x: box.x, y: box.y, width: box.width, height: box.height };
    const x = Math.max(0, Math.floor(box.x / scale)), y = Math.max(0, Math.floor(box.y / scale));
    const right = Math.min(imageWidth, Math.ceil((box.x + box.width) / scale)), bottom = Math.min(imageHeight, Math.ceil((box.y + box.height) / scale));
    return { x, y, width: right - x, height: bottom - y };
  }

  function message(box, imageBox, imageWidth, imageHeight) {
    if (box.kind === 'shadow') {
      const trimmed = Math.max(imageBox.x, imageBox.y, imageWidth - imageBox.x - imageBox.width, imageHeight - imageBox.y - imageBox.height);
      return `Found the edges · trimmed ${trimmed} px of shadow · Enter applies`;
    }
    return 'Found the edges · trimmed a plain border · Enter applies';
  }

  async function readPixels(blob, side = AUTO_CROP_SCAN_SIDE) {
    const bitmap = await root.createImageBitmap(blob);
    try {
      const scale = Math.min(1, side / Math.max(bitmap.width, bitmap.height));
      const width = Math.max(1, Math.round(bitmap.width * scale)), height = Math.max(1, Math.round(bitmap.height * scale));
      const canvas = document.createElement('canvas');
      canvas.width = width; canvas.height = height;
      const context = canvas.getContext('2d', { willReadFrequently: true });
      context.drawImage(bitmap, 0, 0, width, height);
      return { data: context.getImageData(0, 0, width, height).data, width, height, scale };
    } finally {
      bitmap.close?.();
    }
  }

  // One call: the status line is the dock hint once an image is open, and a second call would restart it at 3 s.
  function say(text) { root.officekitScreenshotStatus?.(text, HINT_MS); }

  // Finds the content box of the image as it is now and makes it the pending crop. Returns the crop, or null.
  async function autoCrop() {
    const editor = editorState();
    if (!editor?.bitmap) { root.officekitScreenshotStatus?.('Choose an image first.'); return null; }
    if (state.busy) return null;
    if (root.officekitScreenshotRemoveBackground?.state?.active) root.officekitScreenshotRemoveBackground.deactivate();
    if (editor.tool !== 'crop') root.officekitScreenshotSetTool?.('crop');
    setPanel(false);
    state.busy = true;
    const token = ++state.token, original = editor.original, edits = editor.operations;
    const button = byId('screenshot-crop-auto');
    button?.setAttribute('aria-busy', 'true');
    try {
      const pixels = await readPixels(await root.officekitScreenshotCurrentImage());
      // A different image, an undo or a new edit while scanning makes the result stale: drop it. Edits replace the
      // operations array, so comparing the array is enough.
      if (token !== state.token || editor.original !== original || editor.operations !== edits) return null;
      const box = contentBox(pixels.data, pixels.width, pixels.height);
      if (!box) { say('No plain border found · the image already fills its edges'); return null; }
      const imageBox = toImageBox(box, pixels.scale, editor.width, editor.height);
      const crop = root.officekitSetScreenshotPendingCrop(imageBox, true);
      say(message(box, crop, editor.width, editor.height));
      return crop;
    } catch (error) {
      if (token === state.token) root.officekitScreenshotStatus?.(error?.message || 'The edges could not be found. Your image is unchanged.');
      return null;
    } finally {
      if (token === state.token) { state.busy = false; button?.removeAttribute('aria-busy'); }
    }
  }

  // Panel on or off: the chip's pressed state and the strip's hint follow it.
  function setPanel(on) {
    state.panel = Boolean(on);
    byId('screenshot-crop-panel')?.setAttribute('aria-pressed', String(state.panel));
    const hint = byId('screenshot-crop-panel-hint');
    if (hint) hint.hidden = !state.panel;
  }

  // Turns Panel on (switching to Crop) or off. Used by the chip, Shift+P and Remove background on a screenshot.
  function choosePanel(on = !state.panel) {
    const editor = editorState();
    if (on && !editor?.bitmap) { root.officekitScreenshotStatus?.('Choose an image first.'); return false; }
    if (on) {
      if (root.officekitScreenshotRemoveBackground?.state?.active) root.officekitScreenshotRemoveBackground.deactivate();
      if (editor.tool !== 'crop') root.officekitScreenshotSetTool?.('crop');
    }
    setPanel(on);
    if (on) say('Panel · click a card, dialog or window to crop to it');
    return state.panel;
  }

  // Finds the panel under an image point of the image as it is now and makes it the pending crop.
  async function panelCrop(point) {
    const editor = editorState();
    if (!editor?.bitmap || state.busy) return null;
    state.busy = true;
    const token = ++state.token, original = editor.original, edits = editor.operations;
    try {
      const pixels = await readPixels(await root.officekitScreenshotCurrentImage(), PANEL_SCAN_SIDE);
      if (token !== state.token || editor.original !== original || editor.operations !== edits) return null;
      // Another tool picked, or Panel turned off, while the image was decoding: nothing is proposed.
      if (editor.tool !== 'crop' || !state.panel) return null;
      const found = panelBox(pixels.data, pixels.width, pixels.height, point.x * pixels.scale, point.y * pixels.scale);
      if (!found.box) {
        say(found.reason === 'whole' ? 'No separate panel here · click inside a card, dialog or window'
          : found.reason === 'small' ? 'That area is too small · click inside a larger panel'
            : 'No panel found there · click inside a card, dialog or window');
        return null;
      }
      const crop = root.officekitSetScreenshotPendingCrop(toImageBox(found.box, pixels.scale, editor.width, editor.height));
      say(`Found the panel · ${crop.width} × ${crop.height} px · Enter applies`);
      return crop;
    } catch (error) {
      if (token === state.token) root.officekitScreenshotStatus?.(error?.message || 'The panel could not be found. Your image is unchanged.');
      return null;
    } finally {
      if (token === state.token) state.busy = false;
    }
  }

  function visible() { return !byId('tab-screenshot')?.classList.contains('hidden'); }

  function bind() {
    byId('screenshot-crop-auto')?.addEventListener('click', () => void autoCrop());
    byId('screenshot-crop-panel')?.addEventListener('click', () => choosePanel());
    // With Panel on, a click in the Crop tool (a press that does not travel) finds the panel under it; a drag still
    // draws a crop as usual. The editor leaves a pending crop alone on such a click, so the two never compete.
    const canvas = byId('screenshot-canvas');
    let press = null;
    canvas?.addEventListener('pointerdown', event => { press = event.button > 0 ? null : { x: event.clientX, y: event.clientY }; });
    canvas?.addEventListener('pointerup', event => {
      const start = press;
      press = null;
      const editor = editorState();
      if (!start || !state.panel || editor?.tool !== 'crop' || !editor.bitmap) return;
      if (Math.hypot(event.clientX - start.x, event.clientY - start.y) > PANEL_CLICK_TRAVEL) return;
      const point = root.officekitScreenshotCoordinates?.(event);
      if (point) void panelCrop(point);
    });
    // Shift+C runs Auto and Shift+P turns Panel on, from any tool. Capture phase, so the editor's own C (the Crop
    // tool) does not also fire.
    document.addEventListener('keydown', event => {
      if (!visible() || event.repeat) return;
      const active = document.activeElement;
      const editable = Boolean(active?.isContentEditable || ['INPUT', 'TEXTAREA', 'SELECT'].includes(active?.tagName));
      if (!event.shiftKey || event.metaKey || event.ctrlKey || event.altKey || editable || !editorState()?.bitmap) return;
      const key = event.key.toLowerCase();
      if (key !== 'c' && key !== 'p') return;
      event.preventDefault();
      event.stopImmediatePropagation();
      if (key === 'c') void autoCrop(); else choosePanel(true);
    }, true);
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', bind, { once: true });
  else bind();
  Object.assign(root, { officekitAutoCropScreenshot: autoCrop, officekitScreenshotContentBox: contentBox, officekitScreenshotAutoCropBox: toImageBox,
    officekitScreenshotPanelBox: panelBox, officekitScreenshotPanelCrop: panelCrop, officekitScreenshotChoosePanel: choosePanel,
    officekitScreenshotPanelOn: () => state.panel,
    officekitScreenshotAutoCropLimits: { AUTO_CROP_LINE_SHARE, AUTO_CROP_COLOUR_TOLERANCE, AUTO_CROP_CLEAR_ALPHA, AUTO_CROP_SCAN_SIDE, AUTO_CROP_MIN_SIDE,
      PANEL_SCAN_SIDE, PANEL_COLOUR_TOLERANCE, PANEL_SEED_RADIUS, PANEL_WHOLE_SHARE, PANEL_CLICK_TRAVEL } });
})();
