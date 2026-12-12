// Screenshot editor: Auto crop (approved mock `screenshot-auto-crop`, 2026-12-12).
//
// The Auto chip, first in the Crop strip (shortcut Shift+C), finds where the content starts and sets the pending
// crop to it. Nothing is cut until Apply crop or Enter, so the box can be adjusted first. A border is what lies
// between an edge and the content and is the same along a whole line: transparent pixels (the shadow around a
// macOS window capture) or one plain colour (a solid desktop or margin). The scan runs here, on the image as it is
// now (earlier crops, rotations and marks included); nothing leaves the Mac.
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

  const state = { busy: false, token: 0 };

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

  async function readPixels(blob) {
    const bitmap = await root.createImageBitmap(blob);
    try {
      const scale = Math.min(1, AUTO_CROP_SCAN_SIDE / Math.max(bitmap.width, bitmap.height));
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

  function visible() { return !byId('tab-screenshot')?.classList.contains('hidden'); }

  function bind() {
    byId('screenshot-crop-auto')?.addEventListener('click', () => void autoCrop());
    // Shift+C runs Auto from any tool. Capture phase, so the editor's own C (the Crop tool) does not also fire.
    document.addEventListener('keydown', event => {
      if (!visible() || event.repeat) return;
      const active = document.activeElement;
      const editable = Boolean(active?.isContentEditable || ['INPUT', 'TEXTAREA', 'SELECT'].includes(active?.tagName));
      if (event.shiftKey && !event.metaKey && !event.ctrlKey && !event.altKey && event.key.toLowerCase() === 'c' && !editable && editorState()?.bitmap) {
        event.preventDefault();
        event.stopImmediatePropagation();
        void autoCrop();
      }
    }, true);
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', bind, { once: true });
  else bind();
  Object.assign(root, { officekitAutoCropScreenshot: autoCrop, officekitScreenshotContentBox: contentBox, officekitScreenshotAutoCropBox: toImageBox,
    officekitScreenshotAutoCropLimits: { AUTO_CROP_LINE_SHARE, AUTO_CROP_COLOUR_TOLERANCE, AUTO_CROP_CLEAR_ALPHA, AUTO_CROP_SCAN_SIDE, AUTO_CROP_MIN_SIDE } });
})();
