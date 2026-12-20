import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';
import vm from 'node:vm';

// RGBA pixels: `paint(x, y)` returns [r, g, b, a] for each pixel.
function pixels(width, height, paint) {
  const data = new Uint8ClampedArray(width * height * 4);
  for (let y = 0; y < height; y += 1) for (let x = 0; x < width; x += 1) data.set(paint(x, y), (y * width + x) * 4);
  return data;
}
const inside = (x, y, box) => x >= box.x && y >= box.y && x < box.x + box.width && y < box.y + box.height;
const CONTENT = [40, 90, 200, 255];

// Loads the module with a small fake page. `pixelsFor(width, height)` paints the scanned canvas.
function load({ editor = null, pixelsFor = null, bitmapSize = [40, 30], hidden = false } = {}) {
  const calls = { pending: [], hints: [], status: [], statusMs: [], tools: [], removeBgOff: 0, draws: [] };
  const listeners = new Map(), nodes = new Map();
  const node = id => {
    if (!nodes.has(id)) {
      const handlers = new Map(), attrs = {};
      nodes.set(id, { id, handlers, attrs,
        addEventListener: (type, fn) => handlers.set(type, fn),
        setAttribute: (key, value) => { attrs[key] = String(value); }, removeAttribute: key => { delete attrs[key]; },
        classList: { contains: name => name === 'hidden' && id === 'tab-screenshot' && hidden } });
    }
    return nodes.get(id);
  };
  const context = {
    console, JSON, Math, Number, Map, Set, Uint8ClampedArray,
    officekitScreenshot: editor,
    document: {
      readyState: 'complete', activeElement: null,
      getElementById: node,
      addEventListener: (type, fn, capture) => listeners.set(type, { fn, capture }),
      createElement: () => {
        const canvas = { width: 0, height: 0 };
        canvas.getContext = (kind, options) => ({
          options,
          drawImage: (...args) => calls.draws.push(args.slice(1)),
          getImageData: (x, y, w, h) => ({ data: pixelsFor(w, h) }),
        });
        return canvas;
      },
    },
    createImageBitmap: async blob => ({ width: bitmapSize[0], height: bitmapSize[1], blob, closed: false, close() { this.closed = true; } }),
    officekitScreenshotCurrentImage: async () => ({ size: 10 }),
    officekitSetScreenshotPendingCrop: (rect, auto) => { calls.pending.push([rect, auto]); return { x: rect.x, y: rect.y, width: rect.width, height: rect.height }; },
    officekitShowScreenshotHint: (text, ms) => calls.hints.push([text, ms]),
    officekitScreenshotStatus: (text, ms) => { calls.status.push(text); calls.statusMs.push(ms); },
    officekitScreenshotSetTool: tool => { calls.tools.push(tool); if (editor) editor.tool = tool; },
    officekitScreenshotRemoveBackground: { state: { active: false }, deactivate() { calls.removeBgOff += 1; this.state.active = false; } },
    // The fake canvas is the image at 1 CSS px per image px.
    officekitScreenshotCoordinates: event => ({ x: event.clientX, y: event.clientY }),
  };
  vm.runInNewContext(fs.readFileSync('assets/officekit-screenshot-autocrop.js', 'utf8'), context);
  const key = event => {
    const record = { defaultPrevented: false, stopped: false, repeat: false, metaKey: false, ctrlKey: false, altKey: false, ...event };
    listeners.get('keydown').fn({ ...record, preventDefault() { record.defaultPrevented = true; }, stopImmediatePropagation() { record.stopped = true; } });
    return record;
  };
  return { context, calls, node, listeners, key };
}

const editorWith = (overrides = {}) => ({ bitmap: { width: 40, height: 30 }, original: { name: 'shot.png' }, operations: [], width: 40, height: 30, tool: 'select', ...overrides });

// ---- the scan ----

test('a window capture: clear edges around the content are trimmed as shadow', () => {
  const { context } = load();
  const box = { x: 5, y: 4, width: 30, height: 22 };
  const found = context.officekitScreenshotContentBox(pixels(40, 30, (x, y) => (inside(x, y, box) ? CONTENT : [0, 0, 0, 0])), 40, 30);
  assert.deepEqual({ ...found }, { ...box, kind: 'shadow' });
});

test('the soft, part-transparent shadow is border, while the opaque window edge is content', () => {
  const { context } = load();
  const box = { x: 6, y: 3, width: 28, height: 20 };
  // Alpha ramps up towards the window but stays under the clear threshold, as a macOS window shadow does.
  const paint = (x, y) => {
    if (inside(x, y, box)) return CONTENT;
    const distance = Math.min(Math.abs(x - box.x), Math.abs(x - (box.x + box.width - 1)), Math.abs(y - box.y), Math.abs(y - (box.y + box.height - 1)));
    return [0, 0, 0, Math.max(0, 200 - distance * 30)];
  };
  const found = context.officekitScreenshotContentBox(pixels(40, 30, paint), 40, 30);
  assert.deepEqual({ ...found }, { ...box, kind: 'shadow' });
  const { AUTO_CROP_CLEAR_ALPHA } = context.officekitScreenshotAutoCropLimits;
  assert.ok(200 < AUTO_CROP_CLEAR_ALPHA, 'the test shadow stays under the clear threshold');
});

test('a plain margin with slight noise is trimmed as a border, to the pixel', () => {
  const { context } = load();
  const box = { x: 7, y: 2, width: 25, height: 24 };
  const noise = (x, y) => ((x * 7 + y * 13) % 17) - 8; // within ±8 of the margin colour
  const found = context.officekitScreenshotContentBox(pixels(40, 30, (x, y) => (inside(x, y, box) ? CONTENT : [58 + noise(x, y), 110 + noise(x, y), 165, 255])), 40, 30);
  assert.deepEqual({ ...found }, { ...box, kind: 'border' });
});

test('one stray pixel in a border line does not stop the trim, but a hairline across it does', () => {
  const { context } = load();
  const width = 400, height = 60, box = { x: 20, y: 10, width: 360, height: 40 };
  const stray = pixels(width, height, (x, y) => (inside(x, y, box) ? CONTENT : (x === 200 && y === 3 ? [0, 0, 0, 255] : [255, 255, 255, 255])));
  assert.deepEqual({ ...context.officekitScreenshotContentBox(stray, width, height) }, { ...box, kind: 'border' });
  // A dark line at y = 5 across the content's width is content: the trim stops above it.
  const hairline = pixels(width, height, (x, y) => (inside(x, y, box) || (y === 5 && x >= box.x && x < box.x + box.width) ? CONTENT : [255, 255, 255, 255]));
  assert.equal(context.officekitScreenshotContentBox(hairline, width, height).y, 5);
});

test('a margin that wraps a corner is trimmed on both sides, and a clear edge needs no neighbour', () => {
  const { context } = load();
  // White on the left and bottom (they meet at a corner), content to the top and right edges.
  const corner = { x: 6, y: 0, width: 34, height: 25 };
  const found = context.officekitScreenshotContentBox(pixels(40, 30, (x, y) => (inside(x, y, corner) ? CONTENT : [250, 250, 250, 255])), 40, 30);
  assert.deepEqual({ ...found }, { ...corner, kind: 'border' });
  // Clear above, the content to every other edge: the clear rows go on their own.
  const clearTop = { x: 0, y: 6, width: 40, height: 24 };
  const shadow = context.officekitScreenshotContentBox(pixels(40, 30, (x, y) => (inside(x, y, clearTop) ? CONTENT : [0, 0, 0, 0])), 40, 30);
  assert.deepEqual({ ...shadow }, { ...clearTop, kind: 'shadow' });
});

test('a flat strip of content touching one edge (a title bar, a solid panel) is not taken for a margin', () => {
  const { context } = load();
  // A grey bar along the top edge only, over varied content: no neighbouring side shares its colour.
  const busy = (x, y) => [(x * 37 + y * 11) % 256, (x * 5 + y * 29) % 256, (x * y) % 256, 255];
  const titleBar = pixels(40, 30, (x, y) => (y < 4 ? [220, 220, 220, 255] : busy(x, y)));
  assert.equal(context.officekitScreenshotContentBox(titleBar, 40, 30), null);
  // The same with the strip down the right edge.
  const panel = pixels(40, 30, (x, y) => (x >= 34 ? [30, 30, 30, 255] : busy(x, y)));
  assert.equal(context.officekitScreenshotContentBox(panel, 40, 30), null);
  // A grey title bar on top and a black panel down the right meet at a corner, but in different colours: neither
  // is a margin (QA-2).
  // Wide enough that each outer line is plain on 99.5 % of it despite the shared corner pixel.
  const twoColours = pixels(400, 300, (x, y) => (x === 399 ? [30, 30, 30, 255] : y < 4 ? [220, 220, 220, 255] : busy(x, y)));
  assert.equal(context.officekitScreenshotContentBox(twoColours, 400, 300), null);
});

test('nothing to trim, a gradient edge, one plain colour or a sliver left all return null', () => {
  const { context } = load();
  const box = context.officekitScreenshotContentBox;
  assert.equal(box(pixels(40, 30, () => CONTENT), 40, 30), null, 'content to every edge');
  assert.equal(box(pixels(40, 30, () => [255, 255, 255, 255]), 40, 30), null, 'one plain colour');
  assert.equal(box(pixels(40, 30, () => [0, 0, 0, 0]), 40, 30), null, 'fully transparent');
  // A gradient wallpaper changes along every line, so it is not a border.
  const gradient = pixels(40, 30, (x, y) => (inside(x, y, { x: 5, y: 5, width: 30, height: 20 }) ? CONTENT : [x * 6, y * 8, 120, 255]));
  assert.equal(box(gradient, 40, 30), null, 'gradient');
  const sliver = pixels(40, 30, (x, y) => (inside(x, y, { x: 10, y: 10, width: 7, height: 12 }) ? CONTENT : [0, 0, 0, 0]));
  assert.equal(box(sliver, 40, 30), null, 'content under the minimum side');
  const { AUTO_CROP_MIN_SIDE } = context.officekitScreenshotAutoCropLimits;
  assert.equal(AUTO_CROP_MIN_SIDE, 8);
  const justEnough = pixels(40, 30, (x, y) => (inside(x, y, { x: 10, y: 10, width: 8, height: 8 }) ? CONTENT : [0, 0, 0, 0]));
  assert.deepEqual({ ...box(justEnough, 40, 30) }, { x: 10, y: 10, width: 8, height: 8, kind: 'shadow' });
});

test('bad input returns null rather than throwing', () => {
  const { context } = load();
  const box = context.officekitScreenshotContentBox;
  assert.equal(box(new Uint8ClampedArray(16), 0, 4), null);
  assert.equal(box(new Uint8ClampedArray(16), 2.5, 2), null);
  assert.equal(box(new Uint8ClampedArray(8), 2, 2), null, 'too few bytes');
  assert.equal(box(null, 2, 2), null);
});

test('a box from a scaled scan is widened to whole image pixels and clamped', () => {
  const { context } = load();
  const widen = context.officekitScreenshotAutoCropBox;
  assert.deepEqual({ ...widen({ x: 3, y: 2, width: 10, height: 5 }, 1, 40, 30) }, { x: 3, y: 2, width: 10, height: 5 });
  // At a third, x 3 → 9, right 13 → 39 (39.0), y 2 → 6, bottom 7 → 21.
  assert.deepEqual({ ...widen({ x: 3, y: 2, width: 10, height: 5 }, 1 / 3, 40, 30) }, { x: 9, y: 6, width: 30, height: 15 });
  // Fractional edges round outwards: x 2 → 6.67 → 6 (down), right 4 → 13.33 → 14 (up), never to the nearest.
  assert.deepEqual({ ...widen({ x: 2, y: 2, width: 2, height: 2 }, 0.3, 100, 100) }, { x: 6, y: 6, width: 8, height: 8 });
  // Rounding up never passes the image edge.
  assert.deepEqual({ ...widen({ x: 0, y: 0, width: 7, height: 7 }, 0.3, 20, 20) }, { x: 0, y: 0, width: 20, height: 20 });
});

// ---- Auto: the whole flow ----

const shadowed = box => (w, h) => pixels(w, h, (x, y) => (inside(x, y, box) ? CONTENT : [0, 0, 0, 0]));

test('Auto scans the image as it is now, switches to Crop and proposes the content as the pending crop', async () => {
  const editor = editorWith();
  const page = load({ editor, pixelsFor: shadowed({ x: 5, y: 4, width: 30, height: 22 }) });
  const sources = [];
  page.context.officekitScreenshotCurrentImage = async () => { const blob = { size: 99 }; sources.push(blob); return blob; };
  const crop = await page.context.officekitAutoCropScreenshot();
  assert.equal(sources.length, 1, 'the current image, rendered by the editor');
  assert.deepEqual(page.calls.tools, ['crop']);
  assert.deepEqual(JSON.parse(JSON.stringify(page.calls.pending)), [[{ x: 5, y: 4, width: 30, height: 22 }, true]]);
  assert.deepEqual({ ...crop }, { x: 5, y: 4, width: 30, height: 22 });
  assert.deepEqual(page.calls.status, ['Found the edges · trimmed 5 px of shadow · Enter applies']);
  assert.deepEqual(page.calls.statusMs, [8000], 'one call, held 8 s in the dock (UX-2)');
  assert.equal(page.calls.hints.length, 0, 'no second call that would restart it at 3 s');
  assert.deepEqual(page.calls.draws, [[0, 0, 40, 30]], 'scanned at full size');
});

test('a plain border reads as such, and an image with no border says so and proposes nothing', async () => {
  const editor = editorWith({ tool: 'crop' });
  const plain = load({ editor, pixelsFor: (w, h) => pixels(w, h, (x, y) => (inside(x, y, { x: 2, y: 2, width: 36, height: 26 }) ? CONTENT : [255, 255, 255, 255])) });
  await plain.context.officekitAutoCropScreenshot();
  assert.deepEqual(plain.calls.tools, [], 'already on Crop');
  assert.equal(plain.calls.status.at(-1), 'Found the edges · trimmed a plain border · Enter applies');

  const full = load({ editor: editorWith(), pixelsFor: (w, h) => pixels(w, h, () => CONTENT) });
  assert.equal(await full.context.officekitAutoCropScreenshot(), null);
  assert.equal(full.calls.pending.length, 0);
  assert.equal(full.calls.status.at(-1), 'No plain border found · the image already fills its edges');
  assert.equal(full.calls.statusMs.at(-1), 8000);
});

test('a large image is scanned at 4096 px on its longer side and the box is widened back to image pixels', async () => {
  const editor = editorWith({ width: 8192, height: 100 });
  const page = load({ editor, bitmapSize: [8192, 100], pixelsFor: shadowed({ x: 100, y: 5, width: 3000, height: 40 }) });
  await page.context.officekitAutoCropScreenshot();
  assert.deepEqual(page.calls.draws, [[0, 0, 4096, 50]]);
  assert.deepEqual(JSON.parse(JSON.stringify(page.calls.pending[0][0])), { x: 200, y: 10, width: 6000, height: 80 });
});

test('a result that went stale while scanning (undo, a new edit or another image) is dropped', async () => {
  const editor = editorWith();
  const page = load({ editor, pixelsFor: shadowed({ x: 5, y: 4, width: 30, height: 22 }) });
  page.context.officekitScreenshotCurrentImage = async () => { editor.operations = [{ type: 'rotate' }]; return { size: 1 }; };
  assert.equal(await page.context.officekitAutoCropScreenshot(), null);
  assert.equal(page.calls.pending.length, 0);

  const other = editorWith();
  const swapped = load({ editor: other, pixelsFor: shadowed({ x: 5, y: 4, width: 30, height: 22 }) });
  swapped.context.officekitScreenshotCurrentImage = async () => { other.original = { name: 'next.png' }; return { size: 1 }; };
  assert.equal(await swapped.context.officekitAutoCropScreenshot(), null);
  assert.equal(swapped.calls.pending.length, 0);
});

test('Auto runs one scan at a time, shows busy, and clears it after', async () => {
  const editor = editorWith();
  const page = load({ editor, pixelsFor: shadowed({ x: 5, y: 4, width: 30, height: 22 }) });
  const waiting = [];
  const release = () => { for (const resolve of waiting.splice(0)) resolve({ size: 1 }); };
  page.context.officekitScreenshotCurrentImage = () => new Promise(resolve => { waiting.push(resolve); });
  const first = page.context.officekitAutoCropScreenshot();
  assert.equal(page.node('screenshot-crop-auto').attrs['aria-busy'], 'true');
  const second = page.context.officekitAutoCropScreenshot();
  release();
  assert.equal(await second, null, 'a second press while scanning does nothing');
  await first;
  assert.equal(page.calls.pending.length, 1);
  assert.equal(page.node('screenshot-crop-auto').attrs['aria-busy'], undefined);
});

test('Auto without an image, or when the render fails, says so and leaves the image alone', async () => {
  const none = load({ editor: null });
  assert.equal(await none.context.officekitAutoCropScreenshot(), null);
  assert.deepEqual(none.calls.status, ['Choose an image first.']);

  const failing = load({ editor: editorWith() });
  failing.context.officekitScreenshotCurrentImage = async () => { throw new Error('The image could not be read.'); };
  assert.equal(await failing.context.officekitAutoCropScreenshot(), null);
  assert.equal(failing.calls.status.at(-1), 'The image could not be read.');
  assert.equal(failing.calls.pending.length, 0);
  // The next press works again.
  failing.context.officekitScreenshotCurrentImage = async () => ({ size: 1 });
  failing.context.officekitScreenshotCurrentImage = async () => { throw {}; };
  await failing.context.officekitAutoCropScreenshot();
  assert.equal(failing.calls.status.at(-1), 'The edges could not be found. Your image is unchanged.');
});

test('Auto leaves Remove background first, so its subject overlay does not sit over the crop', async () => {
  const page = load({ editor: editorWith(), pixelsFor: shadowed({ x: 5, y: 4, width: 30, height: 22 }) });
  page.context.officekitScreenshotRemoveBackground.state.active = true;
  await page.context.officekitAutoCropScreenshot();
  assert.equal(page.calls.removeBgOff, 1);
});

test('the Auto chip runs Auto; Shift+C runs it from any tool and keeps C for the Crop tool', async () => {
  const editor = editorWith();
  const page = load({ editor, pixelsFor: shadowed({ x: 5, y: 4, width: 30, height: 22 }) });
  await page.node('screenshot-crop-auto').handlers.get('click')();
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(page.calls.pending.length, 1);

  assert.equal(page.listeners.get('keydown').capture, true, 'capture phase, ahead of the editor');
  const shiftC = page.key({ key: 'C', shiftKey: true });
  assert.equal(shiftC.defaultPrevented, true);
  assert.equal(shiftC.stopped, true);
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(page.calls.pending.length, 2);

  for (const event of [{ key: 'c' }, { key: 'C', shiftKey: true, metaKey: true }, { key: 'C', shiftKey: true, altKey: true }, { key: 'C', shiftKey: true, repeat: true }]) {
    const record = page.key(event);
    assert.equal(record.stopped, false, JSON.stringify(event));
  }
  page.context.document.activeElement = { tagName: 'INPUT' };
  assert.equal(page.key({ key: 'C', shiftKey: true }).stopped, false, 'typing a capital C in a field');
  page.context.document.activeElement = null;
  editor.bitmap = null;
  assert.equal(page.key({ key: 'C', shiftKey: true }).stopped, false, 'no image');

  const hidden = load({ editor: editorWith(), hidden: true });
  assert.equal(hidden.key({ key: 'C', shiftKey: true }).stopped, false, 'another tab is showing');
});

// ---- markup and wiring ----

test('the Crop strip leads with the Auto chip, and the shortcut sheet lists Shift+C', () => {
  const html = fs.readFileSync('index.html', 'utf8');
  const strip = html.slice(html.indexOf('id="screenshot-strip-crop"'), html.indexOf('id="screenshot-strip-background"'));
  const auto = strip.indexOf('id="screenshot-crop-auto"');
  assert.ok(auto > 0 && auto < strip.indexOf('<span>Ratio</span>'), 'Auto comes before Ratio');
  assert.match(strip, /<button type="button" id="screenshot-crop-auto" class="screenshot-seg" data-crop-auto aria-pressed="false" title="Auto · find the content's edges · ⇧C">Auto<\/button>/);
  assert.match(html, /<dt><kbd>⇧<\/kbd> <kbd>C<\/kbd><\/dt><dd>Auto crop · find the content's edges, then Enter applies<\/dd>/);
});

test('the Auto crop script ships and loads after the editor scripts it calls', () => {
  const html = fs.readFileSync('index.html', 'utf8');
  const tag = html.indexOf('<script src="./assets/officekit-screenshot-autocrop.js"></script>');
  assert.ok(tag > html.indexOf('<script src="./assets/officekit-screenshot-frame.js"></script>'));
  assert.ok(tag > html.indexOf('officekit-screenshot.js"></script>'));
  assert.match(fs.readFileSync('scripts/build-ui-assets.mjs', 'utf8'), /'officekit-screenshot-autocrop\.js'\), path\.join\(stage, 'officekit-screenshot-autocrop\.js'\)/);
});

test('Remove background reads the image through the editor, never the last saved (framed or lossy) file', () => {
  const source = fs.readFileSync('assets/officekit-screenshot-remove-bg.js', 'utf8');
  const body = source.slice(source.indexOf('async function currentImage()'), source.indexOf('// ---- overlay'));
  assert.match(body, /return root\.officekitScreenshotCurrentImage\(\);/);
  assert.doesNotMatch(body, /lastExport/);
});

// ---- Panel (approved mock screenshot-panel-crop, 2026-12-13) ----

const toPlain = value => JSON.parse(JSON.stringify(value));
const page0 = { panelBox: (...args) => load().context.officekitScreenshotPanelBox(...args) };

// A dark card with text on a dimmed page, like a reply dialog over a timeline.
const PAGE = [60, 70, 80, 255], CARD = [0, 0, 0, 255], TEXT = [230, 233, 234, 255];
const CARD_BOX = { x: 10, y: 6, width: 24, height: 16 };
function dialog(w, h, scale = 1) {
  const card = { x: CARD_BOX.x * scale, y: CARD_BOX.y * scale, width: CARD_BOX.width * scale, height: CARD_BOX.height * scale };
  return pixels(w, h, (x, y) => {
    if (!inside(x, y, card)) return (x + y) % 7 === 0 ? [62, 72, 82, 255] : PAGE;
    // A line of text across the card's middle, and a word touching the click point.
    if (y === card.y + Math.floor(card.height / 2) && x > card.x + 2 && x < card.x + card.width - 3) return TEXT;
    return CARD;
  });
}

test('Panel finds the card under a click, even a click on its text', () => {
  const data = dialog(40, 30);
  assert.deepEqual(toPlain(page0.panelBox(data, 40, 30, 20, 10)), { box: CARD_BOX });
  // The click lands on a text pixel: the card's own background is the commonest colour around it.
  assert.deepEqual(toPlain(page0.panelBox(data, 40, 30, 20, CARD_BOX.y + CARD_BOX.height / 2)), { box: CARD_BOX });
});

test('a click on the page itself, a sliver, or bad input finds no panel', () => {
  assert.deepEqual(toPlain(page0.panelBox(dialog(40, 30), 40, 30, 2, 2)), { reason: 'whole' });
  const sliver = pixels(40, 30, (x, y) => (x >= 18 && x < 22 && y >= 10 && y < 20 ? CARD : (x + y) % 2 ? [200, 0, 0, 255] : [0, 0, 200, 255]));
  assert.deepEqual(toPlain(page0.panelBox(sliver, 40, 30, 20, 15)), { reason: 'small' });
  const clear = pixels(40, 30, () => [0, 0, 0, 0]);
  assert.deepEqual(toPlain(page0.panelBox(clear, 40, 30, 20, 15)), { reason: 'none' });
  assert.deepEqual(toPlain(page0.panelBox(null, 40, 30, 1, 1)), { reason: 'none' });
  assert.deepEqual(toPlain(page0.panelBox(dialog(40, 30), 40, 30, Number.NaN, 1)), { reason: 'none' });
  assert.deepEqual(toPlain(page0.panelBox(new Uint8ClampedArray(4), 40, 30, 1, 1)), { reason: 'none' });
});

test('with Panel on, a click in Crop proposes the card; a drag, Panel off or another tool does not', async () => {
  const editor = editorWith({ tool: 'select' });
  const page = load({ editor, pixelsFor: dialog });
  const canvas = page.node('screenshot-canvas');
  const click = async (x, y, to = [x, y]) => {
    canvas.handlers.get('pointerdown')({ button: 0, clientX: x, clientY: y });
    canvas.handlers.get('pointerup')({ button: 0, clientX: to[0], clientY: to[1] });
    await new Promise(resolve => setImmediate(resolve));
  };
  await click(20, 10);
  assert.equal(page.calls.pending.length, 0, 'Panel is off');

  page.node('screenshot-crop-panel').handlers.get('click')();
  assert.deepEqual(page.calls.tools, ['crop'], 'Panel switches to Crop');
  assert.equal(page.node('screenshot-crop-panel').attrs['aria-pressed'], 'true');
  assert.equal(page.node('screenshot-crop-panel-hint').hidden, false);
  assert.equal(page.context.officekitScreenshotPanelOn(), true);

  await click(20, 10);
  assert.deepEqual(toPlain(page.calls.pending), [[CARD_BOX, null]], 'a plain pending crop, not an Auto one');
  assert.equal(page.calls.status.at(-1), 'Found the panel · 24 × 16 px · Enter applies');

  await click(20, 10, [30, 20]);
  assert.equal(page.calls.pending.length, 1, 'a drag draws its own crop');
  await click(2, 2);
  assert.equal(page.calls.pending.length, 1);
  assert.equal(page.calls.status.at(-1), 'No separate panel here · click inside a card, dialog or window');

  editor.tool = 'arrow';
  await click(20, 10);
  assert.equal(page.calls.pending.length, 1, 'only in the Crop tool');
  editor.tool = 'crop';

  page.node('screenshot-crop-panel').handlers.get('click')();
  assert.equal(page.node('screenshot-crop-panel').attrs['aria-pressed'], 'false');
  assert.equal(page.node('screenshot-crop-panel-hint').hidden, true);
  await click(20, 10);
  assert.equal(page.calls.pending.length, 1, 'Panel toggled off');
});

test('Panel scans a large image at 1600 px and widens the card back to image pixels', async () => {
  const editor = editorWith({ tool: 'crop', width: 4000, height: 3000, bitmap: { width: 4000, height: 3000 } });
  const page = load({ editor, bitmapSize: [4000, 3000], pixelsFor: (w, h) => dialog(w, h, w / 40) });
  page.context.officekitScreenshotChoosePanel(true);
  const crop = await page.context.officekitScreenshotPanelCrop({ x: 2000, y: 1000 });
  assert.deepEqual(toPlain(page.calls.draws[0].slice(-2)), [1600, 1200]);
  assert.deepEqual(toPlain(crop), { x: 1000, y: 600, width: 2400, height: 1600 });
});

test('a Panel result that went stale while scanning is dropped, and Auto turns Panel off', async () => {
  const editor = editorWith({ tool: 'crop' });
  const page = load({ editor, pixelsFor: dialog });
  page.context.officekitScreenshotChoosePanel(true);
  const pending = page.context.officekitScreenshotPanelCrop({ x: 20, y: 10 });
  editor.operations = [{ type: 'rect' }];
  assert.equal(await pending, null);
  assert.equal(page.calls.pending.length, 0);
  await page.node('screenshot-crop-auto').handlers.get('click')();
  assert.equal(page.context.officekitScreenshotPanelOn(), false);
  assert.equal(page.node('screenshot-crop-panel').attrs['aria-pressed'], 'false');
});

test('a click just inside a card\'s corner still finds the card', () => {
  const card = { x: 50, y: 40, width: 100, height: 80 };
  const data = pixels(200, 160, (x, y) => (inside(x, y, card) ? CARD : PAGE));
  assert.deepEqual(toPlain(page0.panelBox(data, 200, 160, 51, 41)), { box: card });
  assert.deepEqual(toPlain(page0.panelBox(data, 200, 160, 10, 10)), { reason: 'whole' });
});

test('a Panel result is dropped when another tool is picked or Panel is turned off while scanning', async () => {
  for (const leave of [editor => { editor.tool = 'arrow'; }, (editor, page) => page.context.officekitScreenshotChoosePanel(false)]) {
    const editor = editorWith({ tool: 'crop' });
    const page = load({ editor, pixelsFor: dialog });
    page.context.officekitScreenshotChoosePanel(true);
    const pending = page.context.officekitScreenshotPanelCrop({ x: 20, y: 10 });
    leave(editor, page);
    assert.equal(await pending, null);
    assert.equal(page.calls.pending.length, 0);
  }
});

test('Remove background counts one subject, not all of them together', () => {
  const root = {};
  const document = { readyState: 'loading', addEventListener() {}, getElementById: () => null };
  vm.runInNewContext(fs.readFileSync('assets/officekit-screenshot-remove-bg.js', 'utf8'), { window: root, globalThis: root, document });
  const { subjectShare } = root.officekitScreenshotRemoveBackground;
  const map = (...runs) => Uint8Array.from(runs.flatMap(([label, count]) => Array(count).fill(label)));
  assert.equal(subjectShare(map([1, 45], [2, 45], [0, 10])), 0.45);
  assert.equal(subjectShare(map([1, 95], [0, 5])), 0.95);
  assert.equal(subjectShare(map([0, 10])), 0);
  assert.equal(subjectShare(new Uint8Array(0)), 0);
});

test('Panel without an image says so; Shift+P turns Panel on from any tool and leaves Remove background', () => {
  const empty = load({ editor: editorWith({ bitmap: null }) });
  assert.equal(empty.context.officekitScreenshotChoosePanel(true), false);
  assert.deepEqual(empty.calls.status, ['Choose an image first.']);

  const editor = editorWith({ tool: 'arrow' });
  const page = load({ editor });
  page.context.officekitScreenshotRemoveBackground.state.active = true;
  const shiftP = page.key({ key: 'P', shiftKey: true });
  assert.equal(shiftP.stopped, true);
  assert.equal(page.calls.removeBgOff, 1);
  assert.deepEqual(page.calls.tools, ['crop']);
  assert.equal(page.context.officekitScreenshotPanelOn(), true);
  assert.equal(page.key({ key: 'p' }).stopped, false, 'plain P stays with the editor');
  page.context.document.activeElement = { tagName: 'TEXTAREA' };
  assert.equal(page.key({ key: 'P', shiftKey: true }).stopped, false, 'typing a capital P');
});

test('the Crop strip has Panel beside Auto with its hint, the shortcut sheet lists Shift+P, and switches keep their size', () => {
  const html = fs.readFileSync('index.html', 'utf8');
  const strip = html.slice(html.indexOf('id="screenshot-strip-crop"'), html.indexOf('id="screenshot-strip-background"'));
  assert.match(strip, /data-crop-auto[^>]*>Auto<\/button><button type="button" id="screenshot-crop-panel" class="screenshot-seg" data-crop-panel aria-pressed="false" title="Panel · click a card, dialog or window to crop to it · ⇧P">Panel<\/button>/);
  assert.match(strip, /<span id="screenshot-crop-panel-hint" class="text-\[var\(--ok-muted\)\]" hidden>Click a card or window to crop to it<\/span>/);
  assert.match(html, /<dt><kbd>⇧<\/kbd> <kbd>P<\/kbd><\/dt><dd>Crop to a panel · click a card, dialog or window, then Enter applies<\/dd>/);
  const css = fs.readFileSync('assets/officekit.input.css', 'utf8');
  // The strip's 28 px rule squashed the Shadow switch into a square (owner report, 2026-12-13).
  assert.match(css, /#screenshot-options-bar :is\(input, select, button\):not\(:where\(\.toggle, \.ok-swatch\)\) \{ height: 28px !important;/);
  assert.match(css, /#screenshot-options-bar \.toggle \{ --size: 18px;/);
});

test('Remove background hands a whole-image subject to Panel instead of cutting it', () => {
  const source = fs.readFileSync('assets/officekit-screenshot-remove-bg.js', 'utf8');
  assert.match(source, /const SCREENSHOT_SUBJECT_SHARE = 0\.9;/);
  assert.match(source, /subjectShare\(state\.labels\) >= SCREENSHOT_SUBJECT_SHARE\) \{\s*deactivate\(\);\s*root\.officekitScreenshotChoosePanel\?\.\(true\);/);
});
