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
    { text: 'Saved 2 photos · 5.0 MB → 600 KB in “Holiday (smaller)”. Originals unchanged.', bad: false });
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
