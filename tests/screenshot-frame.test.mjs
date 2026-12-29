import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';
import vm from 'node:vm';
import { screenshotEditorSource, SCREENSHOT_MODULES } from '../scripts/build-app-ui.mjs';

// Migrated from the 1.0.190 UI's tests. assets/officekit-screenshot-frame.js runs whole inside the app bundle, and so
// does the editor's page code, which the build cuts out of legacy/index.html (screenshotEditorSource in
// scripts/build-app-ui.mjs). Only that cut is read here, so every assertion is about code that ships.
const legacy = fs.readFileSync('legacy/index.html', 'utf8');
const html = legacy.slice(legacy.indexOf('/* SCREENSHOT EDITOR CLIENT START */'), legacy.indexOf('let currentExtractedData = null;'));
const plain = value => JSON.parse(JSON.stringify(value));

// A small DOM: nodes by id, created elements, and attribute queries over every node the page holds.
function frameEditor({ storage = {}, storageThrows = false, bitmap = true, canvasBox = { left: 40, top: 30, width: 200, height: 100 } } = {}) {
  const nodes = new Map(), created = [];
  function makeNode(id, tagName = 'DIV') {
    const handlers = new Map();
    return { id, tagName, dataset: {}, style: {}, attrs: {}, children: [], hidden: false, checked: false, textContent: '',
      clientWidth: 600, clientHeight: 400, clientLeft: 0, clientTop: 0, scrollLeft: 0, scrollTop: 0,
      setAttribute(key, value) { this.attrs[key] = String(value); }, getAttribute(key) { return this.attrs[key] ?? null; },
      removeAttribute(key) { delete this.attrs[key]; },
      addEventListener(type, fn) { handlers.set(type, [...(handlers.get(type) || []), fn]); },
      fire(type) { for (const fn of handlers.get(type) || []) fn({}); },
      append(...children) { this.children.push(...children); },
      replaceChildren(...children) { this.children = children; },
      getBoundingClientRect: () => ({ left: 0, top: 0, width: 600, height: 400 }) };
  }
  // The backdrop exists only once the module has made it and put it in the stage, as in a browser.
  const node = id => {
    if (id === 'screenshot-frame-backdrop') return nodes.get(id) ?? null;
    if (!nodes.has(id)) nodes.set(id, makeNode(id));
    return nodes.get(id);
  };
  node('screenshot-canvas').getBoundingClientRect = () => canvasBox;
  node('screenshot-canvas-stage').append = (...children) => { for (const child of children) nodes.set(child.id, child); };
  // The strip's segmented buttons, as index.html marks them up.
  const buttons = [
    ...['S', 'M', 'L'].map(size => Object.assign(makeNode(`padding-${size}`, 'BUTTON'), { dataset: { framePadding: size } })),
    ...['0', '12', '24'].map(corners => Object.assign(makeNode(`corners-${corners}`, 'BUTTON'), { dataset: { frameCorners: corners } })),
  ];
  const all = () => [...buttons, ...node('screenshot-frame-swatches').children];
  const store = { ...storage };
  const localStorage = {
    getItem(key) { if (storageThrows) throw new Error('blocked'); return store[key] ?? null; },
    setItem(key, value) { if (storageThrows) throw new Error('blocked'); store[key] = value; },
  };
  const state = { bitmap: bitmap ? { width: 1000, height: 500 } : null, width: 1000, height: 500, operations: [], undo: [], redo: [], frame: null,
    lastExport: { blob: 'old' }, exportUrl: 'blob:old' };
  const hints = [], revoked = [];
  const context = {
    officekitScreenshot: state, localStorage, URL: { revokeObjectURL: url => revoked.push(url) },
    officekitShowScreenshotHint: message => hints.push(message),
    document: {
      readyState: 'complete', getElementById: node,
      createElement: tagName => { const element = makeNode(`created-${created.length}`, tagName.toUpperCase()); created.push(element); return element; },
      querySelectorAll: selector => {
        const attribute = selector.match(/^\[data-([a-z-]+)\]$/)?.[1];
        const key = attribute?.replace(/-([a-z])/g, (_, letter) => letter.toUpperCase());
        return key ? all().filter(element => element.dataset[key] !== undefined) : [];
      },
      addEventListener() {},
    },
  };
  context.globalThis = context;
  vm.runInNewContext(fs.readFileSync('assets/officekit-screenshot-frame.js', 'utf8'), context);
  const swatch = id => node('screenshot-frame-swatches').children.find(child => child.dataset.framePreset === id);
  return { context, state, node, buttons, store, hints, revoked, swatch, created };
}

test('the strip offers None and the eight gradients as radio swatches, None first', () => {
  const e = frameEditor();
  assert.deepEqual(plain(e.context.officekitScreenshotFramePresets.map(preset => preset.id)),
    ['none', 'sunset', 'ocean', 'mint', 'amber', 'sky', 'peach', 'graphite', 'dusk']);
  const swatches = e.node('screenshot-frame-swatches').children;
  assert.equal(swatches.length, 9);
  for (const swatch of swatches) {
    assert.equal(swatch.getAttribute('role'), 'radio');
    assert.ok(swatch.title, 'every swatch has a tooltip');
    assert.ok(swatch.getAttribute('aria-label'));
  }
  assert.equal(e.swatch('none').getAttribute('aria-label'), 'No frame');
  assert.match(e.swatch('ocean').style.background, /linear-gradient\(135deg, #2193B0, #6DD5ED\)/);
  assert.equal(e.swatch('none').getAttribute('aria-checked'), 'true', 'no frame until one is chosen');
});

test('the swatch gradients match the engine presets', () => {
  const engine = fs.readFileSync('officekit/engines/engine_screenshot_editor.py', 'utf8');
  const e = frameEditor();
  for (const { id } of e.context.officekitScreenshotFramePresets.filter(preset => preset.id !== 'none')) {
    const colours = e.swatch(id).style.background.match(/#[0-9A-F]{6}/g);
    const row = engine.match(new RegExp(`"${id}": \\((.*)\\),`))?.[1] || '';
    assert.deepEqual(row.match(/#[0-9A-F]{6}/g), colours, id);
  }
});

test('choosing a swatch sets the frame operation that Copy and Save append; None removes it', () => {
  const e = frameEditor();
  assert.equal(e.context.officekitScreenshotFrameOperation(), null);
  e.swatch('ocean').fire('click');
  assert.deepEqual(plain(e.context.officekitScreenshotFrameOperation()), { type: 'frame', preset: 'ocean', padding: 'M', corners: 12, shadow: true });
  assert.equal(e.swatch('ocean').getAttribute('aria-checked'), 'true');
  assert.equal(e.swatch('none').getAttribute('aria-checked'), 'false');
  assert.equal(e.hints.at(-1), 'Ocean frame');
  e.swatch('none').fire('click');
  assert.equal(e.context.officekitScreenshotFrameOperation(), null);
  assert.equal(e.state.frame, null);
  assert.equal(e.hints.at(-1), 'No frame');
});

test('padding, corners and shadow change the frame and show which is chosen', () => {
  const e = frameEditor();
  e.swatch('dusk').fire('click');
  e.buttons.find(button => button.dataset.framePadding === 'L').fire('click');
  e.buttons.find(button => button.dataset.frameCorners === '24').fire('click');
  e.node('screenshot-frame-shadow').checked = false;
  e.node('screenshot-frame-shadow').fire('change');
  assert.deepEqual(plain(e.context.officekitScreenshotFrameOperation()), { type: 'frame', preset: 'dusk', padding: 'L', corners: 24, shadow: false });
  const pressed = attribute => e.buttons.filter(button => button.getAttribute('aria-pressed') === 'true').map(button => button.dataset[attribute]).filter(Boolean);
  assert.deepEqual(pressed('framePadding'), ['L']);
  assert.deepEqual(pressed('frameCorners'), ['24']);
});

test('each frame change is one undo step; the same choice again is none, and restore puts a frame back', () => {
  const e = frameEditor(), ocean = { preset: 'ocean', padding: 'M', corners: 12, shadow: true };
  e.state.redo = [[]];
  e.node('screenshot-undo-button').disabled = true;
  e.swatch('ocean').fire('click');
  assert.deepEqual(plain(e.state.undo), [{ framed: true, frame: null }]);
  assert.deepEqual(plain(e.state.redo), []);
  assert.equal(e.node('screenshot-undo-button').disabled, false);
  assert.equal(e.node('screenshot-redo-button').disabled, true);
  e.swatch('ocean').fire('click');
  assert.equal(e.state.undo.length, 1);
  e.buttons.find(button => button.dataset.framePadding === 'S').fire('click');
  assert.deepEqual(plain(e.state.undo.at(-1)), { framed: true, frame: ocean });
  e.context.officekitRestoreScreenshotFrame(e.state.undo.at(-1).frame);
  assert.deepEqual(plain(e.state.frame), ocean);
  assert.equal(e.buttons.find(button => button.dataset.framePadding === 'M').getAttribute('aria-pressed'), 'true');
  e.context.officekitRestoreScreenshotFrame(null);
  assert.equal(e.state.frame, null);
  assert.equal(e.state.undo.length, 2, 'restore adds no step');
  for (let i = 0; i < 30; i += 1) e.swatch(i % 2 ? 'mint' : 'sky').fire('click');
  assert.equal(e.state.undo.length, 20);
});

test('opening the Frame tool follows the last choice, not what undo and redo passed through', () => {
  const e = frameEditor(), { officekitRestoreScreenshotFrame: restore, officekitOpenScreenshotFrame: open } = e.context;
  e.swatch('sunset').fire('click');
  const sunset = e.state.frame;
  e.swatch('none').fire('click');
  restore(sunset); restore(null); // Undo, then Redo
  open();
  assert.equal(e.state.frame, null, 'None was the last choice');
  // The frame the tool put on by itself, undone: opening the tool again leaves it off and keeps Redo.
  const f = frameEditor();
  f.context.officekitOpenScreenshotFrame();
  f.state.redo = [{ framed: true, frame: f.state.frame }]; f.state.undo = [];
  f.context.officekitRestoreScreenshotFrame(null);
  f.context.officekitOpenScreenshotFrame();
  assert.equal(f.state.frame, null);
  assert.equal(f.state.redo.length, 1);
  // Once Redo has nothing to bring back, opening the tool applies the last choice as it always did.
  f.state.redo = [];
  f.context.officekitOpenScreenshotFrame();
  assert.ok(f.state.frame);
  f.context.officekitRestoreScreenshotFrame(null);
  // Undone, then a padding click: the last preset comes back with that padding, and stays the remembered one.
  const preset = JSON.parse(f.store['officekit.screenshot.frame']).preset;
  assert.notEqual(preset, 'none');
  f.buttons.find(button => button.dataset.framePadding === 'L').fire('click');
  assert.equal(f.state.frame.preset, preset);
  assert.equal(f.state.frame.padding, 'L');
  assert.equal(JSON.parse(f.store['officekit.screenshot.frame']).preset, preset);
  // After None was chosen, padding alone does not bring a frame back.
  f.swatch('none').fire('click');
  f.buttons.find(button => button.dataset.framePadding === 'S').fire('click');
  assert.equal(f.state.frame, null);
  // With a frame on the image, padding changes that frame: Ocean, Sunset, Undo, Padding stays on Ocean.
  const h = frameEditor();
  h.swatch('ocean').fire('click');
  const ocean = h.state.frame;
  h.swatch('sunset').fire('click');
  h.context.officekitRestoreScreenshotFrame(ocean);
  h.buttons.find(button => button.dataset.framePadding === 'L').fire('click');
  assert.equal(h.state.frame.preset, 'ocean');
  // A new image starts from the last choice, whatever undo and redo showed on the one before.
  const g = frameEditor();
  g.swatch('sunset').fire('click');
  const before = g.state.frame;
  g.buttons.find(button => button.dataset.framePadding === 'L').fire('click');
  g.context.officekitRestoreScreenshotFrame(before); // Undo
  assert.equal(g.buttons.find(button => button.dataset.framePadding === 'L').getAttribute('aria-pressed'), 'false');
  g.context.officekitResetScreenshotFrame();
  assert.equal(g.buttons.find(button => button.dataset.framePadding === 'L').getAttribute('aria-pressed'), 'true');
});

test('a frame change makes an earlier saved file out of date and leaves the marks alone', () => {
  const e = frameEditor();
  e.node('screenshot-download-link').hidden = false;
  e.node('screenshot-download-link').setAttribute('href', 'blob:old');
  e.swatch('mint').fire('click');
  assert.equal(e.state.lastExport, null);
  assert.deepEqual(e.revoked, ['blob:old']);
  assert.equal(e.node('screenshot-download-link').hidden, true);
  assert.equal(e.node('screenshot-download-link').getAttribute('href'), null);
  assert.deepEqual(e.state.operations, [], 'the marks are untouched');
});

test('with no image open, the frame controls change nothing', () => {
  const e = frameEditor({ bitmap: false });
  e.swatch('ocean').fire('click');
  assert.equal(e.state.frame, null);
  assert.equal(e.context.officekitScreenshotFrameOperation(), null);
});

test('the last choice is remembered and opening the Frame tool on the next image applies it', () => {
  const first = frameEditor();
  first.swatch('peach').fire('click');
  first.buttons.find(button => button.dataset.framePadding === 'S').fire('click');
  const stored = first.store['officekit.screenshot.frame'];
  assert.deepEqual(JSON.parse(stored), { preset: 'peach', padding: 'S', corners: 12, shadow: true });

  const next = frameEditor({ storage: { 'officekit.screenshot.frame': stored } });
  assert.equal(next.state.frame, null, 'a new image starts without a frame');
  next.context.officekitOpenScreenshotFrame();
  assert.deepEqual(plain(next.context.officekitScreenshotFrameOperation()), { type: 'frame', preset: 'peach', padding: 'S', corners: 12, shadow: true });
});

test('a remembered None leaves the next image without a frame when the tool opens', () => {
  const e = frameEditor({ storage: { 'officekit.screenshot.frame': JSON.stringify({ preset: 'none', padding: 'L', corners: 0, shadow: false }) } });
  const saved = e.state.lastExport;
  e.context.officekitOpenScreenshotFrame();
  assert.equal(e.context.officekitScreenshotFrameOperation(), null);
  assert.equal(e.buttons.find(button => button.dataset.framePadding === 'L').getAttribute('aria-pressed'), 'true', 'its other settings still show');
  assert.equal(e.state.lastExport, saved, 'opening the tool does not make the saved file out of date (QA-10)');
  assert.deepEqual(e.hints, [], 'and says nothing');
});

test('opening the tool keeps a frame the image already has', () => {
  const e = frameEditor();
  e.swatch('sky').fire('click');
  e.context.officekitOpenScreenshotFrame();
  assert.equal(e.context.officekitScreenshotFrameOperation().preset, 'sky');
});

test('unreadable or blocked storage falls back to the defaults and the frame still works', () => {
  for (const options of [{ storage: { 'officekit.screenshot.frame': '{not json' } },
    { storage: { 'officekit.screenshot.frame': JSON.stringify({ preset: 'rainbow', padding: 'XL', corners: 7, shadow: 'yes' }) } },
    { storageThrows: true }]) {
    const e = frameEditor(options);
    e.context.officekitOpenScreenshotFrame();
    assert.deepEqual(plain(e.context.officekitScreenshotFrameOperation()), { type: 'frame', preset: 'ocean', padding: 'M', corners: 12, shadow: true }, JSON.stringify(options));
    e.swatch('amber').fire('click');
    assert.equal(e.context.officekitScreenshotFrameOperation().preset, 'amber');
  }
});

test('reset clears the frame for a new or cleared image', () => {
  const e = frameEditor();
  e.swatch('ocean').fire('click');
  e.context.officekitResetScreenshotFrame();
  assert.equal(e.state.frame, null);
  assert.equal(e.node('screenshot-frame-backdrop').hidden, true);
});

test('the preview puts the gradient behind the canvas, padded by the share of its longer side', () => {
  const e = frameEditor();
  e.swatch('ocean').fire('click');
  const backdrop = e.node('screenshot-frame-backdrop');
  // The canvas shows 200 × 100 at (40, 30); M padding is 10 % of 200 = 20 px on screen.
  assert.equal(backdrop.hidden, false);
  assert.deepEqual([backdrop.style.left, backdrop.style.top, backdrop.style.width, backdrop.style.height], ['20px', '10px', '240px', '140px']);
  assert.match(backdrop.style.background, /#2193B0/);
  assert.equal(backdrop.style.zIndex, '-1');
  assert.equal(backdrop.style.pointerEvents, 'none');
  const stage = e.node('screenshot-canvas-stage');
  assert.equal(stage.style.isolation, 'isolate', 'the stage stacks the backdrop above its own background');
  assert.match(stage.style.padding, /^\d+px$/);
  // 12-point corners on a 1000 px image, shown at 0.2 scale.
  assert.equal(e.node('screenshot-canvas').style.borderRadius, '2.4000000000000004px');
  assert.match(e.node('screenshot-canvas').style.boxShadow, /rgb\(0 0 0 \/ 35%\)/);
  // The canvas's white panel and outline step aside, so clear edges show the backdrop as the saved file does (UX-1).
  assert.equal(e.node('screenshot-canvas').style.backgroundColor, 'transparent');
  assert.equal(e.node('screenshot-canvas').style.borderColor, 'transparent');
});

test('the preview follows shadow off and None', () => {
  const e = frameEditor();
  e.swatch('ocean').fire('click');
  e.node('screenshot-frame-shadow').checked = false;
  e.node('screenshot-frame-shadow').fire('change');
  assert.equal(e.node('screenshot-canvas').style.boxShadow, 'none');
  e.swatch('none').fire('click');
  assert.equal(e.node('screenshot-frame-backdrop').hidden, true);
  assert.equal(e.node('screenshot-canvas').style.borderRadius, '');
  assert.equal(e.node('screenshot-canvas').style.backgroundColor, '', 'its own panel comes back');
  assert.equal(e.node('screenshot-canvas').style.borderColor, '');
  assert.equal(e.node('screenshot-canvas-stage').style.padding, '', 'the stage gets its own padding back');
});

test('the file bar reads the framed size while a frame is on', () => {
  const e = frameEditor();
  e.context.officekitRenderScreenshotFrame();
  assert.equal(e.node('screenshot-dimensions').textContent, '1000 × 500');
  e.swatch('ocean').fire('click');
  assert.equal(e.node('screenshot-dimensions').textContent, '1000 × 500 · framed 1200 × 700');
  e.buttons.find(button => button.dataset.framePadding === 'L').fire('click');
  assert.equal(e.node('screenshot-dimensions').textContent, '1000 × 500 · framed 1320 × 820');
});

test('framed size and corner radius follow the engine rules', () => {
  const { context } = frameEditor();
  assert.deepEqual(plain(context.officekitScreenshotFramedSize({ padding: 'S' }, 200, 100)), { width: 224, height: 124 });
  assert.deepEqual(plain(context.officekitScreenshotFramedSize({ padding: 'M' }, 200, 100)), { width: 240, height: 140 });
  assert.equal(context.officekitScreenshotFrameCornerRadius(12, 1440, 900), 12);
  assert.equal(context.officekitScreenshotFrameCornerRadius(24, 2880, 1800), 48);
  assert.equal(context.officekitScreenshotFrameCornerRadius(24, 40, 30), 15);
});

// ---- the editor page code: export and validation (the markup is in tests/app-screenshot-parity.test.mjs) ----

function section(start, end) {
  const from = html.indexOf(start), to = html.indexOf(end, from);
  assert.ok(from >= 0 && to > from, `${start} … ${end}`);
  return html.slice(from, to);
}

test('Copy and Save append the frame as the last operation, after the marks or a full-image crop', () => {
  const source = section('function officekitScreenshotOperationsForExport', 'async function officekitExportScreenshot');
  const state = { operations: [], bitmap: { width: 80, height: 60 } };
  let frame = null;
  const context = { officekitScreenshot: state, officekitScreenshotFrameOperation: () => frame };
  vm.runInNewContext(source, context);
  assert.deepEqual(plain(context.officekitScreenshotOperationsForExport()), [{ type: 'crop', x: 0, y: 0, width: 80, height: 60 }]);
  frame = { type: 'frame', preset: 'ocean', padding: 'M', corners: 12, shadow: true };
  assert.deepEqual(plain(context.officekitScreenshotOperationsForExport()).map(op => op.type), ['crop', 'frame']);
  state.operations = [{ type: 'mask', x: 0, y: 0, width: 5, height: 5, color: '#000000' }];
  assert.deepEqual(plain(context.officekitScreenshotOperationsForExport()).map(op => op.type), ['mask', 'frame']);
  assert.equal(state.operations.length, 1, 'the frame never joins the editable marks');
  // Copy uses the same list, so a copied image has the frame too.
  const copy = section('async function officekitCopyEditedScreenshot', 'async function officekitApplyScreenshotRegion');
  assert.match(copy, /officekitEditScreenshot\(state\.original, officekitScreenshotOperationsForExport\(\), 'png'\)/);
});

test('the client validator takes a frame only as the last edit, and one- or two-point sized stamps', () => {
  const source = section('function officekitValidateScreenshotOperations', 'async function officekitRenderScreenshotPreview');
  const context = { TextEncoder };
  vm.runInNewContext(source, context);
  const validate = operations => context.officekitValidateScreenshotOperations(operations, 100, 80);
  const frame = { type: 'frame', preset: 'ocean', padding: 'M', corners: 12, shadow: true };
  const stamp = { type: 'stamp', stamp: 'check', x: 0, y: 0, width: 40, height: 40, points: [[20, 20]], size: 28 };
  assert.deepEqual(plain(validate([stamp, frame])), { width: 100, height: 80 });
  assert.deepEqual(plain(validate([{ ...stamp, points: [[20, 20], [5, 5]] }])), { width: 100, height: 80 });
  assert.deepEqual(plain(validate([{ type: 'frame', preset: 'dusk' }])), { width: 100, height: 80 }, 'padding, corners and shadow have defaults');
  assert.throws(() => validate([frame, stamp]), /last edit/);
  for (const bad of [{ preset: 'rainbow' }, { padding: 'XL' }, { corners: 6 }, { shadow: 'yes' }]) {
    assert.throws(() => validate([{ ...frame, ...bad }]), /valid frame/, JSON.stringify(bad));
  }
  for (const bad of [{ points: [] }, { points: [[1, 1], [2, 2], [3, 3]] }, { size: 11 }, { size: 257 }, { size: 20.5 }, { stamp: 'smile' }]) {
    assert.throws(() => validate([{ ...stamp, ...bad }]), /valid stamp|annotation path/, JSON.stringify(bad));
  }
});

test('the API client sends a frame operation', () => {
  const client = section('async function officekitEditScreenshot', 'const operationJson');
  assert.match(client, /'stamp', 'frame'\]\.includes\(operation\.type\)/);
});

test('the frame script ships in the app bundle and runs after the editor', () => {
  // The redesign has no script tags: the build puts the editor modules into the bundle, in this order.
  assert.ok(SCREENSHOT_MODULES.indexOf('officekit-screenshot-frame.js') > SCREENSHOT_MODULES.indexOf('officekit-screenshot.js'));
  const read = name => fs.readFileSync(`assets/${name}`, 'utf8');
  const bundled = screenshotEditorSource(legacy, read('officekit-workspace.js'), Object.fromEntries(SCREENSHOT_MODULES.map(name => [name, read(name)])));
  assert.ok(bundled.indexOf(read('officekit-screenshot-frame.js')) > bundled.indexOf(read('officekit-screenshot.js')));
  assert.ok(bundled.indexOf(read('officekit-screenshot.js')) > bundled.indexOf('function officekitScreenshotSetTool'), 'after the page code that opens the tool');
  // Opening the tool applies the remembered frame; clearing the editor drops it.
  assert.match(section('function officekitScreenshotSetTool', 'function officekitValidateScreenshotOperations'), /if \(tool === 'frame'\) officekitOpenScreenshotFrame\?\.\(\);/);
  assert.match(section('function clearScreenshotEditor', 'async function officekitPasteScreenshotFromClipboard'), /state\.frame = null;[\s\S]*officekitResetScreenshotFrame\(\)/);
  assert.match(fs.readFileSync('assets/officekit-workspace.js', 'utf8'), /officekitRenderScreenshotFrame\(\);\n\}/);
});

test('the exact render keeps its unframed PNG with the edits it was made from, apart from what Save writes', () => {
  const source = fs.readFileSync('assets/officekit-workspace.js', 'utf8');
  const body = source.slice(source.indexOf('async function officekitRenderScreenshotExact()'), source.indexOf('officekitRenderScreenshotFrame();', source.indexOf('async function officekitRenderScreenshotExact()')));
  assert.match(body, /const source=state\.operations;const operations=JSON\.parse\(JSON\.stringify\(source\)\);/);
  assert.match(body, /state\.rendered=output\?\{operations:source,original,blob:output\.blob\}:null;/);
});

test('Clear drops the cached preview render along with the last export (CR-3)', () => {
  const start = html.indexOf('state.fallbackUrl = null;');
  const clear = html.slice(start, html.indexOf("document.getElementById('screenshot-canvas').hidden = true;", start));
  assert.match(clear, /state\.lastExport = null;\n\s+state\.rendered = null;/);
});
