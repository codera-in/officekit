import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';
import vm from 'node:vm';
import { imageCodeSource } from '../scripts/build-app-ui.mjs';

// Images (plan 2026-12-20-redesign-phase-d4-images-media): the 1.0.190 image code runs unchanged in the bundle, and
// ui/data/images.js keeps 1.0.190's steps, bounds and copy.
const asset = f => fs.readFileSync(new URL(`../assets/${f}`, import.meta.url), 'utf8');
const window = {};
vm.runInNewContext(fs.readFileSync(new URL('../ui/data/images.js', import.meta.url), 'utf8'), { window, Object, Number, String, Array, Date, JSON, RegExp });
const I = window.OfficeKitImages;
const batchWindow = {};
vm.runInNewContext(asset('officekit-image-batch.js'), { window: batchWindow });
const B = batchWindow.officekitImageBatch;
const plain = x => JSON.parse(JSON.stringify(x));

test('the four 1.0.190 image files are used whole, and the build stops by name when one moves', () => {
  for (const f of ['officekit-image-batch.js', 'officekit-slice-image.js', 'officekit-image-text.js', 'officekit-qr.js']) assert.equal(imageCodeSource(f, asset(f)), asset(f));
  const named = file => new RegExp(`build-app-ui: the 1\\.0\\.190 image code in assets/${file.replace('.', '\\.')} could not be used`);
  assert.throws(() => imageCodeSource('officekit-image-batch.js', asset('officekit-image-batch.js').replace("label: 'For the web (WebP)'", "label: 'Web'").replace('web: {', 'site: {')), named('officekit-image-batch.js'));
  assert.throws(() => imageCodeSource('officekit-slice-image.js', asset('officekit-slice-image.js').replace('collageFiles: 50', 'collageFiles: 60')), named('officekit-slice-image.js'));
  assert.throws(() => imageCodeSource('officekit-image-text.js', asset('officekit-image-text.js').replace("'vision', 'rapidocr', 'tesseract'", "'vision', 'rapidocr', 'tesseract', 'cloud'")), named('officekit-image-text.js'));
  assert.throws(() => imageCodeSource('officekit-qr.js', 'window.OfficeKitQr = ;'), named('officekit-qr.js'));
  assert.throws(() => imageCodeSource('officekit-unknown.js', ''), named('officekit-unknown.js'));
});

test('step titles cover 1.0.190\'s step types in its order, and each default is 1.0.190\'s', () => {
  assert.deepEqual(Object.keys(I.STEP_UI), [...B.STEP_ORDER]);
  const source = asset('officekit-image-batch.js');
  const defaults = vm.runInNewContext(`(${/const DEFAULTS = Object\.freeze\((\{[\s\S]*?\n  \})\);/.exec(source)[1]})`);
  assert.deepEqual(plain(I.stepDefaults(B.ENTRY_STEPS)), plain(defaults));
  // Every old tool name opens on one of 1.0.190's entry steps.
  for (const entry of Object.values(I.ENTRY)) assert.ok(B.ENTRY_STEPS[entry], entry);
  assert.equal(I.MINE_KEY, /const MINE_KEY = '([^']+)'/.exec(source)[1]);
  assert.equal(I.NO_DESKTOP, /const NO_DESKTOP = '([^']+)'/.exec(source)[1]);
});

test('sizes read as 1.0.190 wrote them', () => {
  for (const n of [0, 1, 1023, 1024, 1536, 99.9 * 1024, 100 * 1024, 5 * 1048576, 123.4 * 1048576, 3 * 1024 ** 3, 2 * 1024 ** 4, Infinity, NaN]) assert.equal(I.bytesText(n), B.bytesText(n), String(n));
});

test('a selection keeps only photos, sorted, and 1.0.190\'s bounds and messages hold', () => {
  assert.deepEqual(plain(I.acceptPhotos([{ name: 'notes.txt' }])), { error: 'No photos found in that selection. Choose JPEG, PNG, WebP, HEIC, GIF, TIFF or BMP files.' });
  assert.deepEqual(I.acceptPhotos([]).error, I.NO_PHOTOS);
  assert.deepEqual(plain(I.acceptPhotos([{ name: 'b.HEIC' }, { name: 'a.jpg' }, { name: 'x.doc' }, { name: 'c.tiff' }]).files).map(f => f.name), ['a.jpg', 'b.HEIC', 'c.tiff']);
  assert.equal(I.acceptPhotos(Array.from({ length: 500 }, (_, i) => ({ name: `p${i}.png` }))).files.length, 500);
  assert.equal(I.acceptPhotos(Array.from({ length: 501 }, (_, i) => ({ name: `p${i}.png` }))).error, 'That is more than 500 photos. Choose a smaller batch.');
});

test('the save line is 1.0.190\'s, with skipped photos as a warning', () => {
  assert.deepEqual(plain(I.saveLine({ count: 2, total_in_bytes: 5 * 1048576, size_bytes: 600 * 1024, displayName: 'Holiday (smaller)', skipped: [] })),
    { text: 'Saved 2 photos · 5.2 MB → 614 KB in “Holiday (smaller)”. Originals unchanged.', bad: false });
  const r = I.saveLine({ count: 1, total_in_bytes: 2048, size_bytes: 1024, displayName: 'Out', skipped: [1, 2, 3, 4].map(i => ({ name: `s${i}.jpg`, reason: 'This image could not be processed.' })) });
  assert.equal(r.text, 'Saved 1 photo · 2 KB → 1 KB in “Out”. Originals unchanged. 4 photos couldn’t be processed: s1.jpg (This image could not be processed.); s2.jpg (This image could not be processed.); s3.jpg (This image could not be processed.)…');
  assert.equal(r.bad, true);
});

test('the Photo card rows are 1.0.190\'s', () => {
  assert.deepEqual(plain(I.photoRows({ width: 4032, height: 3024, dpi: 72, camera: 'Apple iPhone', taken: '' })), [['Camera', 'Apple iPhone'], ['Size', '4032 × 3024 · 72 DPI']]);
  assert.deepEqual(plain(I.photoRows({ width: 10, height: 20, dpi: null })), [['Size', '10 × 20']]);
  assert.equal(I.exifDate('nonsense'), 'nonsense');
  assert.match(I.exifDate('2026:09:14 18:42:00'), /2026/);
});

test('a page for one job starts on a setting that changes these photos', () => {
  const jpg = [{ name: 'a.jpg' }, { name: 'b.JPEG' }], convert = B.ENTRY_STEPS.convert;
  assert.deepEqual(plain(I.startForFiles('image_converter', convert, jpg)), [{ type: 'format', format: 'png' }]);
  assert.equal(I.startForFiles('image_converter', convert, [{ name: 'a.jpg' }, { name: 'b.heic' }]), null);
  assert.equal(I.startForFiles('image_batch', convert, jpg), null);
  const size = (width, height) => ({ width, height }), edge = p => (plain(I.startForPhoto('image_resize', B.ENTRY_STEPS.resize, p, 'a.jpg')) || [{}])[0].max_edge;
  assert.equal(edge(size(4000, 3000)), undefined); // 1600 already does something
  assert.equal(edge(size(1080, 1440)), 1280);
  assert.equal(edge(size(512, 384)), 256);
  assert.equal(edge(size(20, 10)), undefined); // under the engine's 16 px
  assert.deepEqual(plain(I.startForPhoto('image_border', B.ENTRY_STEPS.border, size(1000, 800), 'a.jpg')), [{ ...plain(B.ENTRY_STEPS.border[0]), width: 30, corner_radius: 60 }, { type: 'format', format: 'png' }]);
  assert.equal(I.startForPhoto('image_border', B.ENTRY_STEPS.border, size(1000, 800), 'a.png').length, 1);
});

test('what a copy will be is said in plain words', () => {
  const resize = [{ type: 'resize', max_edge: 1600 }], png = [{ type: 'format', format: 'png' }];
  assert.equal(I.resizeNote(resize, { width: 512, height: 384 }), 'Already smaller than 1600 px, nothing to resize');
  assert.equal(I.resizeNote(resize, { width: 1600, height: 900 }), 'Already 1600 px, nothing to resize');
  assert.equal(I.resizeNote(resize, { width: 4000, height: 3000 }), '');
  assert.equal(I.outFormat('a.heic', []), 'JPG');
  assert.equal(I.outFormat('a.jpg', png), 'PNG');
  assert.match(I.biggerNote('a.jpg', png, 100, 300), /^Bigger than the JPG: PNG keeps every dot/);
  assert.equal(I.biggerNote('a.heic', [], 100, 200), 'Bigger than the HEIC: JPG needs more room for the same picture.');
  assert.equal(I.biggerNote('a.jpg', resize, 100, 101), '');
  assert.equal(I.printSize({ width: 512, height: 384 }, 300), '4.3 × 3.3 cm');
  assert.equal(I.printSize({ width: 4000, height: 3000 }, 100), '102 × 76 cm');
});

test('Remove location says what was found and what is gone, never a coordinate', () => {
  const rows = plain(I.foundRows({ found: [{ kind: 'location', text: '' }, { kind: 'camera', text: 'Apple iPhone 16 Pro' }], left: [{ kind: 'camera', text: 'x' }] }));
  assert.deepEqual(rows, [{ label: 'Location', gone: true, text: 'Where it was taken' }, { label: 'Camera', gone: false, text: 'Apple iPhone 16 Pro' }]);
  const report = (...removed) => ({ files: removed.map(r => ({ removed: r })) });
  assert.equal(I.removedLine(report(['date'], [])), 'Details removed from 1 of 2 photos. The other one had none.');
  assert.equal(I.removedLine(report(['date'], ['date'])), 'Details removed from all 2 photos.');
  assert.equal(I.removedLine(report([], [])), 'None of these photos had location or camera details.');
  assert.equal(I.removedLine({ files: [{ name: 'a' }] }), '');
  const held = (n, k) => I.heldLine({ photo_count: n, with_details: k });
  assert.equal(held(2, 0), 'None of these 2 photos holds location or camera details, so there is nothing to remove.');
  assert.equal(held(3, 1), '1 of 3 photos holds location or camera details.');
  assert.equal(held(3, 3), 'All 3 photos hold location or camera details.');
  assert.deepEqual([held(1, 0), held(3), I.heldLine(null)], ['', '', '']);
});
