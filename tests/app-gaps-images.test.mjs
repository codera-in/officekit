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
