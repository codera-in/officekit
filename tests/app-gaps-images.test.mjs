// Behaviours 1.0.190 had and the redesign lost in Images and the Image editor, restored (the "Gaps" sections of
// docs/parity/test-migration/node-media-images-dictation.md and browser-pdf-images-screenshots.md). Each page's own
// code is cut out of ui/wire/ and run here on a stand-in page; what the user sees is in ui-tests/gaps-images.spec.mjs.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';
import vm from 'node:vm';

const read = file => fs.readFileSync(new URL(`../${file}`, import.meta.url), 'utf8');
const images = read('ui/wire/images.js');
const between = (source, from, to) => {
  const a = source.indexOf(from), b = source.indexOf(to, a + from.length);
  assert.ok(a >= 0 && b > a, `${from.trim().slice(0, 40)} … ${to.trim().slice(0, 40)} is in the source`);
  return source.slice(a, b);
};
const protoLine = start => { const line = read('ui/proto/parity-fix-img.js').split('\n').find(text => text.startsWith(start)); assert.ok(line, start); return line; };
const flush = () => new Promise(resolve => setImmediate(resolve));
const esc = text => String(text).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const picture = name => Object.assign(new Blob(['x'], { type: 'image/png' }), { name });

const sliceWindow = { OfficeKitExtensions: { register() {} }, addEventListener() {} };
vm.runInNewContext(read('assets/officekit-slice-image.js'), { window: sliceWindow, FormData, Blob, atob, URL });
const T = sliceWindow.OfficeKitImageTools;
const imagesWindow = {};
vm.runInNewContext(read('ui/data/images.js'), { window: imagesWindow, Object, Number, String, Array, Date, JSON, RegExp });
const IM = imagesWindow.OfficeKitImages;

// ── Compare images: where the change is (image-tools-ui.mjs › the changed region is written … under the stat tiles) ──
const COMPARE = between(images, "  const CMODE={side:'Side by side'", '  /* ── Image to text');
async function compared(answer) {
  const seen = { html: '', handlers: null };
  const spec = { id: 'image_compare', custom: 'img-compare' }, state = {};
  const context = {
    T, IM, BESPOKE: {}, DROPS: {}, spec, tstate: () => state, here: () => true, esc, ico: () => '', hydrate() {}, barLinks() {}, forget() {}, urlOf: file => `blob:${file.name}`,
    thumb: () => '', okExt: () => true, EXT: T.SUPPORTED_EXTENSIONS, fiShell: (s, t, inner) => inner, setHtml: (view, html) => { seen.html = html; }, $: () => null, askPaid: () => true,
    pickFiles: async () => [], paidOr: (t, name, fn) => fn, base: file => file.name, savedLine: () => '', saveBlob: async () => ({ state: 'saved' }), ownBar() {},
    fiWire: (view, s, handlers) => { seen.handlers = handlers; }, postForm: async () => ({ json: async () => answer }), setTimeout: fn => { fn(); return 1; }, clearTimeout() {}, Error, Object, Number, Math, Array,
  };
  vm.runInNewContext(`${protoLine('const fiErr=')}\n${protoLine('const fiPct=')}\n${COMPARE}`, context);
  context.BESPOKE['img-compare'](spec, {}, { n: 'Compare images' });
  context.DROPS['img-compare'](spec, [picture('a.png'), picture('b.png')]);
  await flush(); await flush();
  seen.handlers.set('mode', 'diff'); seen.handlers.draw();
  return seen.html;
}
// What POST /api/image-comparisons answers (officekit/routes/image.py): changed_bbox is [left, upper, right, lower],
// right and lower exclusive.
const CHANGED = { comparable: true, changed_pixels: 12288, changed_ratio: 0.004096, threshold: 8, max_channel_delta: 214, changed_bbox: [1180, 420, 1321, 561], a: { w: 2000, h: 1500 }, b: { w: 2000, h: 1500 }, difference_png: 'data:image/png;base64,AAAA' };

test('Compare images says where the change is, under the three counts, from the box the route answers', async () => {
  const html = await compared(CHANGED);
  assert.match(html, /All the changes fit in an area of 141 × 141, starting 1180 from the left and 420 from the top\./);
  assert.ok(html.indexOf('class="stats"') >= 0 && html.indexOf('class="stats"') < html.indexOf('All the changes fit'), 'the region line follows the counts');
});

test('Compare images leaves the region line out when the route answers no box, or one that is not four whole numbers', async () => {
  for (const box of [null, undefined, [1, 2, 3], [1, 2, 'x', 4], '<b>1</b>', { x: 1, y: 2, w: 3, h: 4 }, [5, 5, 5, 9]]) {
    const html = await compared({ ...CHANGED, changed_bbox: box });
    assert.match(html, /class="stats"/, JSON.stringify(box));
    assert.doesNotMatch(html, /All the changes fit|undefined|NaN|<b>1<\/b>/, JSON.stringify(box));
  }
  assert.doesNotMatch(await compared({ ...CHANGED, changed_pixels: 0, changed_ratio: 0 }), /All the changes fit/, 'no change, no region');
});

// ── Image ↔ data URI: text the server refuses (image-data-uri-recovery.spec.mjs; browser ledger Gap 2) ──
const DATAURI = between(images, '  /* ── Image ↔ data URI ── */', '  /* ── Compare images ── */');
function dataUriPage(answer) {
  const seen = { html: '', bar: null, handlers: null, saved: [], hint: null };
  const spec = { id: 'image_data_uri', custom: 'img-datauri' }, state = {};
  const context = {
    T, BESPOKE: {}, DROPS: {}, tstate: () => state, here: () => true, esc, ico: () => '', hydrate() {}, barLinks() {}, thumb: () => '', okExt: () => true, EXT: [], FI_TYPES: 'PNG',
    fiF: { sel: () => '' }, fiShell: (s, t, inner) => inner, $: () => seen.hint, askPaid: () => true, pickFiles: async () => [], paidOr: (t, name, fn) => fn, base: () => 'x',
    savedLine: (saved, line) => line, resultCopy: async () => {}, toast() {}, saveBlob: async (blob, name) => { seen.saved.push(name); return { state: 'saved', name }; },
    ownBar: (status, buttons, tone) => { seen.bar = { status, buttons, tone }; }, fiWire: (view, s, handlers) => { seen.handlers = handlers; },
    postForm: async () => { const next = answer(); if (next instanceof Error) throw next; return { blob: async () => new Blob(['png']) }; }, Error, Blob, JSON, FormData,
  };
  const view = {};
  Object.defineProperty(view, 'innerHTML', { set: html => { seen.html = html; }, get: () => seen.html });
  vm.runInNewContext(`${protoLine('const fiErr=')}\n${DATAURI}`, context);
  context.BESPOKE['img-datauri'](spec, view, { n: 'Image ↔ data URI' });
  seen.handlers.set('dir', 'decode'); seen.handlers.draw();
  // As a keystroke reaches the page: the box and the line under it are changed in place.
  const type = text => { const attrs = new Map(); seen.box = { value: text, attrs, setAttribute: (k, v) => attrs.set(k, v), removeAttribute: k => attrs.delete(k) }; seen.hint = { dataset: {}, textContent: '' }; seen.handlers.act('input:uri', seen.box); };
  const save = async () => { await seen.bar.buttons[0].fn(); await flush(); };
  const field = () => /<textarea[^>]*id="fi-uri"[^>]*>/.exec(seen.html)[0], hint = () => /<div class="help fi-chk" data-tone="([^"]*)" aria-live="polite">([^<]*)<\/div>/.exec(seen.html).slice(1);
  return { seen, state, type, save, field, hint };
}
const refusal = (status, message) => Object.assign(Error(message), { status });
const WELL_FORMED = 'data:image/png;base64,aGVsbG8=';

test('Image ↔ data URI: text the server refuses marks the box invalid and says why under it, with no Report bug', async () => {
  let next = refusal(422, 'The file contents do not match its image type.');
  const page = dataUriPage(() => next);
  page.type(WELL_FORMED);
  assert.equal(page.seen.bar.buttons[0].dis, false, 'well-formed text can be sent');
  await page.save();
  assert.match(page.field(), /aria-invalid="true"/);
  assert.deepEqual(page.hint(), ['bad', 'The file contents do not match its image type.']);
  assert.doesNotMatch(page.seen.html, /Looks like an image data URI\./);
  // The refusal is the user's text to mend: no alert line, which is where the page adds Report bug.
  assert.doesNotMatch(page.seen.html, /role="alert"|class="errline"/);
  assert.match(page.field() + page.seen.html, />data:image\/png;base64,aGVsbG8=<\/textarea>/, 'the text stays to be mended');
  assert.equal(page.seen.bar.buttons[0].dis, false, 'Save image stays on');
  assert.deepEqual(page.seen.saved, []);
  // Mending the text clears the refusal at once, and the next save goes through.
  page.type('data:image/png;base64,iVBORw0KGgo=');
  assert.equal(page.seen.box.attrs.has('aria-invalid'), false);
  assert.deepEqual([page.seen.hint.dataset.tone, page.seen.hint.textContent], ['ok', 'Looks like an image data URI.']);
  next = null;
  await page.save();
  assert.deepEqual(page.seen.saved, ['decoded-image.png']);
  assert.doesNotMatch(page.field(), /aria-invalid/);
  assert.deepEqual(page.hint(), ['ok', 'Looks like an image data URI.']);
});

test('Image ↔ data URI: a refusal is written as text, and goes when the direction changes', async () => {
  const page = dataUriPage(() => refusal(422, '<img src=x onerror="alert(1)">'));
  page.type(WELL_FORMED);
  await page.save();
  assert.deepEqual(page.hint(), ['bad', '&lt;img src=x onerror=&quot;alert(1)&quot;&gt;']);
  assert.doesNotMatch(page.seen.html, /<img src=x/);
  page.seen.handlers.set('dir', 'decode'); page.seen.handlers.draw();
  assert.deepEqual(page.hint(), ['ok', 'Looks like an image data URI.']);
});

test('Image ↔ data URI: a failure that is not about the text stays an alert, which may be reported', async () => {
  for (const failure of [refusal(500, 'The image tool could not finish. Try again.'), Error('OfficeKit could not reach its local service. Try again.')]) {
    const page = dataUriPage(() => failure);
    page.type(WELL_FORMED);
    await page.save();
    assert.match(page.seen.html, new RegExp(`<div class="errline" role="alert"><span>${failure.message}</span></div>`));
    assert.doesNotMatch(page.field(), /aria-invalid/, 'the text itself is fine');
    assert.deepEqual(page.hint(), ['ok', 'Looks like an image data URI.']);
  }
});

// ── Resize, convert & compress: a picture the engine refuses (image-conversion.spec.mjs › reports malformed image
// input…, approved 2026-12-01: a rejected file carries no Report bug; browser ledger Gap 3) ──
// ui/proto/parity-fix-app.js adds Report bug to every [role=alert] on a tool page, so what the preview's error line
// is drawn as decides whether a report is offered.
const RUN_JOB = between(images, '  async function runJob(', '  const cancelJob=');
const PREVIEW = between(images, '  function previewHTML(){', '  // What this photo says about the person');
function previewLine(RB) {
  const html = vm.runInNewContext(`${PREVIEW}\npreviewHTML()`, { RB: { files: [{ name: 'broken.png' }], index: 0, steps: [{ type: 'format', format: 'webp' }], preview: null, ...RB }, IM, esc, ico: () => '' });
  return /<div class="errline"[^>]*>.*<\/div>/.exec(html)?.[0] ?? html;
}
async function jobError(answers, fail = null) {
  const api = async path => { if (fail && path !== '/api/file-jobs') throw fail; return { json: async () => (path === '/api/file-jobs' ? { id: 'j1' } : answers.shift()) }; };
  const runJob = vm.runInNewContext(`${RUN_JOB}\nrunJob`, { api, sleep: async () => {}, Error, JSON });
  return runJob('image-preview', ['s1'], { steps: [], file_id: 'f0' }).then(() => null, error => error);
}

test('a file job the engine fails is marked as its refusal; a cancelled one and a failure of the service are not', async () => {
  const refused = await jobError([{ state: 'running' }, { state: 'failed', error: 'This image could not be processed.' }]);
  assert.deepEqual([refused.message, refused.refused, refused.cancelled], ['This image could not be processed.', true, undefined]);
  assert.equal((await jobError([{ state: 'failed' }])).refused, true);
  const cancelled = await jobError([{ state: 'cancelled' }]);
  assert.deepEqual([cancelled.cancelled, cancelled.refused], [true, undefined]);
  const down = await jobError([], Object.assign(Error('The photos could not be processed. Review the selection and try again.'), { status: 500 }));
  assert.deepEqual([down.status, down.refused], [500, undefined]);
});

test('the preview keeps what kind of failure it was, with the reason', () => {
  assert.match(images, /e=>\{ if\(run===RB\.run&&!e\.cancelled\)\{ RB\.preview=null; RB\.previewError=e\.message; RB\.previewRefused=!!e\.refused; \} \}/);
});

test('a picture the engine refuses is said in the preview without an alert, so no Report bug is added; an app failure is an alert', () => {
  const refused = previewLine({ previewError: 'This image could not be processed.', previewRefused: true });
  assert.equal(refused, '<div class="errline" role="status" aria-live="assertive"><span>This image could not be processed.</span></div>');
  const failed = previewLine({ previewError: 'The photos could not be processed. Review the selection and try again.', previewRefused: false });
  assert.equal(failed, '<div class="errline" role="alert"><span>The photos could not be processed. Review the selection and try again.</span></div>');
  assert.match(previewLine({ previewError: '<b>x</b>', previewRefused: true }), /<span>&lt;b&gt;x&lt;\/b&gt;<\/span>/);
  // The rule this relies on: Report bug goes on alerts, never on a status line.
  assert.match(read('ui/proto/parity-fix-app.js'), /\$\$\('#v-tool \[role=alert\], #v-tool \.amsg\.err, #v-tool \.pg-msg\.err'\)\.forEach\(/);
});

// ── Settings › Screenshots › Mask style (capture-bar-privacy-settings.mjs › an unknown mask style is never sent) ──
function maskChange() {
  const settings = read('ui/wire/settings.js'), saves = [];
  const styles = /^ {2}const MASK=\[.*$/m.exec(settings);
  assert.ok(styles, 'ui/wire/settings.js lists the mask styles');
  const macChange = vm.runInNewContext(`${styles[0]}\n${between(settings, '  async function macChange(key,x){', '\n  // Recording a global shortcut')}\nmacChange`,
    { st: { sset: 'screenshots' }, saveCb: (sec, update) => saves.push(JSON.parse(JSON.stringify(update))), ST_CH: {} });
  return { saves, choose: value => macChange('cb.maskStyle', { value }) };
}

test('Settings › Screenshots: an unknown mask style is never sent, and each of the four styles is', async () => {
  const p = maskChange();
  for (const value of ['scribble', '', 'Partial', 'box ', '__proto__', '<b>', undefined, null, 3]) await p.choose(value);
  assert.deepEqual(p.saves, [], 'nothing is saved for a style the pane does not offer');
  for (const value of ['partial', 'box', 'pixelate', 'blur']) await p.choose(value);
  assert.deepEqual(p.saves, ['partial', 'box', 'pixelate', 'blur'].map(maskStyle => ({ privacy: { maskStyle } })));
});

// ── Image editor: a failed Copy (legacy/index.html officekitCopyEditedScreenshot → showAppFeedbackToast(message,
// 'error'): an error toast that stays and carries Report bug) ──
const screenshot = read('ui/wire/screenshot.js');
function feedbackToast({ errorToast = true } = {}) {
  const shim = /^ {4}showAppFeedbackToast:(.*),$/m.exec(screenshot);
  assert.ok(shim, 'ui/wire/screenshot.js gives the editor its feedback toast');
  const plain = [], errors = [];
  const show = vm.runInNewContext(`(${shim[1]})`, { toast: message => plain.push(message), window: errorToast ? { OfficeKitToastError: message => errors.push(message) } : {} });
  return { show, plain, errors };
}

test('Image editor: the editor’s error feedback is the toast that stays and carries Report bug; success stays a plain toast', () => {
  const t = feedbackToast();
  t.show('Clipboard access denied.', 'error');
  assert.deepEqual([t.plain, t.errors], [[], ['Clipboard access denied.']]);
  t.show('Edited image copied to the clipboard.', 'success');
  t.show('Working…');
  assert.deepEqual([t.plain, t.errors], [['Edited image copied to the clipboard.', 'Working…'], ['Clipboard access denied.']]);
  // 1.0.190's Copy is the one caller, and it still says which kind each toast is.
  const page = read('legacy/index.html');
  assert.match(page, /officekitScreenshotStatus\(message\);\s+showAppFeedbackToast\(message, 'error'\);/);
  assert.match(page, /showAppFeedbackToast\('Edited image copied to the clipboard\.', 'success'\);/);
});

test('Image editor: before the error toast exists the message is still shown', () => {
  const t = feedbackToast({ errorToast: false });
  t.show('Clipboard access denied.', 'error');
  assert.deepEqual(t.plain, ['Clipboard access denied.']);
});

// ── Image editor › Copy text: Save steps down (image-text.spec.mjs › Copy text is the last rail tool…; browser ledger
// Gap 4). The module marks Save by class; the class has to be the one the new window paints a primary button with. ──
test('Image editor › Copy text: the class the module takes off Save is the one that makes it the primary button here', () => {
  const save = /<button type="button" id="screenshot-export-button"[^>]*class="([^"]*)"/.exec(screenshot);
  assert.ok(save, 'Save is in the editor markup');
  assert.deepEqual(save[1].split(/\s+/), ['btn', 'primary'], 'Save is drawn as the primary button');
  assert.match(read('ui/proto/base.css'), /\.btn\.primary\{background:var\(--primary-bg\)/, 'and .primary is what fills it');
  const module = read('assets/officekit-screenshot-text.js');
  const stepDown = between(module, '// One primary action at a time', 'if (!on) root.officekitRefreshScreenshotObjectSelection');
  assert.match(stepDown, /save\?\.classList\.toggle\('primary', !on\);/, 'Copy text on: Save loses .primary; off: it gets it back');
  // 1.0.190's own classes are still switched, for its tests (tests/image-text.test.mjs).
  assert.match(stepDown, /save\?\.classList\.toggle\('btn-primary', !on\);\s+save\?\.classList\.toggle\('btn-outline', on\);/);
  const copyText = /<button type="button" id="screenshot-copy-text-button" class="([^"]*)"/.exec(screenshot);
  assert.deepEqual(copyText[1].split(/\s+/), ['btn', 'primary'], 'Copy text is the primary button while it shows');
});

// ── Image editor, empty: the Capture bar settings link (screenshot-capture-bar.spec.mjs › the Screenshot editor holds
// no capture bar settings, only a link that opens them in Settings; browser ledger Gap 5). 1.0.190 showed it in the
// drop zone at all times (legacy/index.html, #screenshot-capture-bar-link). ──
test('Image editor: the empty editor shows the Capture bar settings link in its drop zone, as a text link that opens Settings', () => {
  const zone = between(screenshot, '<div class="drop" data-drop>', '<input id="screenshot-file-input"');
  const link = /<a\b[^>]*id="screenshot-capture-bar-link"[^>]*>([^<]*)<\/a>/.exec(zone);
  assert.ok(link, 'the link is in the drop zone');
  assert.equal(link[1], 'Capture bar settings');
  assert.doesNotMatch(link[0], /\shidden\b/, 'and nothing hides it');
  assert.match(link[0], /href="#"/, 'reachable by Tab');
  assert.match(link[0], /class="link se-cbset"/, 'a text link, not a counted button');
  assert.doesNotMatch(link[0], /\bbtn\b/);
  // One click handler serves it and the Image menu's item: both open Settings › Screenshots.
  assert.match(screenshot, /if\(t\.id==='screenshot-capture-bar-link'\|\|t\.id==='screenshot-capture-bar-menu-link'\)\{ stop\(e\); byId\('screenshot-image-menu'\)\.open=false; openCaptureSettings\(\); return; \}/);
  assert.match(screenshot, /const openCaptureSettings=\(\)=>\{ st\.sset='screenshots'; /);
  assert.match(read('legacy/index.html'), /<button type="button" id="screenshot-capture-bar-link" class="ok-text-link" data-officekit-click="officekitOpenCaptureBarSettings\(\)">Capture bar settings<\/button>/);
});

// ── Image editor: why Remove background is off (screenshot-editor-ui.mjs › screenshot editor controls expose hover
// tooltips…; node ledger › the reason Remove background is unavailable is no longer shown on hover). 1.0.190's module
// writes the reason to data-tip; the button's title has to say the same, not still offer ⇧R. ──
function removeBackgroundButton() {
  const block = between(screenshot, '  // Remove background says why it is off', '\n\n');
  const attrs = new Map([['title', 'Remove background · ⇧R']]);
  let changed = null, watched = null;
  const button = { getAttribute: name => (attrs.has(name) ? attrs.get(name) : null), setAttribute: (name, value) => { attrs.set(name, String(value)); if (name === 'data-tip' && changed) changed(); } };
  class MutationObserver { constructor(fn) { changed = fn; } observe(node, options) { watched = { node, options }; } }
  vm.runInNewContext(block, { byId: id => (id === 'screenshot-tool-remove-bg' ? button : null), MutationObserver });
  return { button, attrs, watched: () => watched };
}

test('Image editor: the Remove background button’s title follows the reason 1.0.190’s module gives, and goes back when it is available', () => {
  const { button, attrs, watched } = removeBackgroundButton();
  assert.equal(attrs.get('title'), 'Remove background · ⇧R', 'before the shell has answered');
  assert.equal(watched().node, button);
  assert.deepEqual(JSON.parse(JSON.stringify(watched().options)), { attributes: true, attributeFilter: ['data-tip'] });
  for (const tip of ['Remove background · Needs macOS 14', 'Remove background · Needs the OfficeKit app', 'Remove background · <b>off</b> "now"', 'Remove background · ⇧R']) {
    button.setAttribute('data-tip', tip);
    assert.equal(attrs.get('title'), tip);
  }
  // What the module writes, and where (unchanged 1.0.190 code).
  const module = read('assets/officekit-screenshot-remove-bg.js');
  assert.match(module, /button\.setAttribute\('data-tip', state\.available \? 'Remove background · ⇧R' : `Remove background · \$\{reason\}`\);/);
  assert.match(module, /let reason = 'Needs the OfficeKit app';/);
  assert.match(module, /reason = status\?\.reason \|\| 'Needs macOS 14';/);
  // The window's tooltip is drawn from data-tip, as text.
  assert.match(read('ui/look/charts.js'), /const NL_MARK='\[data-tip\],/);
  assert.match(read('ui/look/charts.js'), /if\(el\.dataset\.tip\) return el\.dataset\.tip;/);
});
