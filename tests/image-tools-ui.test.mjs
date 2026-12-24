// The 1.0.190 Image tools model (assets/officekit-slice-image.js). It runs whole in the app bundle
// (scripts/build-app-ui.mjs imageCodeSource) and ui/wire/images.js builds every Collage, Contact sheet, App & web icons,
// Image ↔ data URI and Compare request with it, checks the answers with it and words the failures with it. These are
// the cases of the 1.0.190 suite for the parts the new pages call; its page markup was replaced by ui/wire/images.js.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const sliceSource = fs.readFileSync(path.join(repoRoot, 'assets/officekit-slice-image.js'), 'utf8');
const wireSource = fs.readFileSync(path.join(repoRoot, 'ui/wire/images.js'), 'utf8');

// Loaded the way the bundle loads it: the old shell's registration is answered and ignored.
function loadSlice() {
  const window = { OfficeKitExtensions: { register() {} }, addEventListener() {} };
  vm.runInNewContext(sliceSource, { window, FormData, Blob, URL, TextEncoder, atob, console });
  return window.OfficeKitImageTools;
}

const api = loadSlice();
const file = (name = 'photo.png', type = 'image/png') => Object.assign(new Blob(['x'], { type }), { name });
// vm arrays and objects come from another realm, so compare plain JSON copies.
const plain = value => JSON.parse(JSON.stringify(value));
const throwsWith = (fn, pattern) => assert.throws(fn, error => error.name === 'ImageToolError' && pattern.test(error.message));

test('the new Image tools pages call only what this suite checks', () => {
  const used = [...new Set([...wireSource.matchAll(/\bT\.([A-Za-z_]+)/g)].map(match => match[1]))].sort();
  assert.deepEqual(used, ['LIMITS', 'SUPPORTED_EXTENSIONS', 'buildCollageForm', 'buildComparisonForm', 'buildContactSheetForm', 'buildIconPackForm',
    'collageCanvas', 'contactSheetPages', 'dataUriToBlob', 'errorMessageFromResponse', 'integerInRange', 'parseComparison', 'parseDataUri', 'validateDataUriText']);
  for (const name of used) assert.ok(api[name] !== undefined, `${name} is exported`);
});

test('collage canvas uses the server formula and refuses oversize layouts before upload', () => {
  const layout = { columns: '2', cell_width: '1200', cell_height: '800', gap: '20', padding: '40', fit: 'contain', background: '#FFFFFF', format: 'png' };
  const canvas = api.collageCanvas(layout, 4);
  assert.equal(canvas.width, 2500);
  assert.equal(canvas.height, 1700);
  assert.equal(canvas.overflow, false);
  const huge = api.collageCanvas({ ...layout, columns: '10', cell_width: '4000', cell_height: '4000' }, 50);
  assert.equal(huge.overflow, true);
  assert.equal(huge.reason, 'The picture would be 40260 × 20160 px, which is too big. Use smaller pictures or fewer columns.');
  assert.throws(() => api.buildCollageForm([file(), file()], { ...layout, columns: '10', cell_width: '4000', cell_height: '4000' }), /which is too big\. Use smaller pictures or fewer columns\./);
  assert.equal(api.collageCanvas({ ...layout, background: 'transparent' }, 2).layout.background, 'transparent');
  throwsWith(() => api.collageCanvas({ ...layout, background: 'red' }, 2), /colour as #RRGGBB/);
  throwsWith(() => api.buildCollageForm([file()], layout), /Choose 2 to 50 images/);
  throwsWith(() => api.buildCollageForm(Array.from({ length: 51 }, () => file()), layout), /Choose 2 to 50 images/);
});

test('contact sheet pages and form follow the bounds', () => {
  assert.equal(api.contactSheetPages(180, 4, 6), 8);
  assert.equal(api.contactSheetPages(5, 4, 6), 1);
  const form = api.buildContactSheetForm([file()], { page: 'letter', orientation: 'landscape', columns: '4', rows: '6', show_names: true, format: 'png-zip' });
  assert.deepEqual(JSON.parse(form.get('sheet')), { page: 'letter', orientation: 'landscape', columns: 4, rows: 6, show_names: true, format: 'png-zip' });
  throwsWith(() => api.buildContactSheetForm([file()], { columns: '0', rows: '6' }), /Columns/);
  throwsWith(() => api.buildContactSheetForm([], { columns: '4', rows: '6' }), /Choose 1 to 200/);
  // The page checks Columns and Rows with the same helper before it draws the preview.
  throwsWith(() => api.integerInRange('11', 1, 10, 'Columns'), /Columns must be a whole number from 1 to 10\./);
  throwsWith(() => api.integerInRange('2.5', 1, 20, 'Rows'), /Rows/);
  assert.equal(api.integerInRange('20', 1, 20, 'Rows'), 20);
});

test('comparison and icon pack requests are bounded', () => {
  const comparison = api.buildComparisonForm(file('a.png'), file('b.png'), { alignment: 'bogus', threshold: '8' });
  assert.equal(comparison.get('alignment'), 'none');
  assert.equal(comparison.get('threshold'), '8');
  throwsWith(() => api.buildComparisonForm(file(), file(), { threshold: 256 }), /Threshold/);
  assert.equal(api.buildIconPackForm(file(), { web: true, windows: true, macos: true }, 'bogus').get('platforms'), 'web,windows,macos');
  assert.equal(api.buildIconPackForm(file(), { web: true }, 'bogus').get('fit'), 'pad');
  throwsWith(() => api.buildIconPackForm(file(), {}, 'pad'), /at least one platform/);
});

test('data URI text is checked against the grammar and size before any request', () => {
  assert.equal(api.validateDataUriText('data:image/svg+xml;base64,PHN2Zz4=').ok, true);
  assert.equal(api.validateDataUriText('data:text/html;base64,PHNjcmlwdD4=').ok, false);
  assert.equal(api.validateDataUriText('data:image/png,AAAA').ok, false);
  assert.equal(api.validateDataUriText('').ok, false);
  const oversize = `data:image/png;base64,${'A'.repeat(api.LIMITS.dataUriChars)}`;
  assert.match(api.validateDataUriText(oversize).reason, /too large/);
});

test('comparison and data URI responses are validated', () => {
  throwsWith(() => api.parseComparison({ a: { w: 1, h: 1 }, b: { w: 1, h: 1 }, comparable: 'yes', threshold: 0 }), /unexpected response/);
  throwsWith(() => api.parseComparison({ a: { w: 1, h: 1 }, b: { w: 1, h: 1 }, comparable: true, threshold: 0, difference_png: 5 }), /unexpected response/);
  throwsWith(() => api.parseDataUri({ data_uri: 'data:image/png;base64,AA', byte_length: 1 }), /unexpected response/);
  const uri = api.parseDataUri({ mime: 'image/png', byte_length: 3, data_uri: 'data:image/png;base64,AAAA' });
  assert.equal(uri.data_uri_length, 'data:image/png;base64,AAAA'.length);
});

test('error states use the server detail text or a fixed message, never raw bodies', () => {
  assert.equal(api.errorMessageFromResponse(413, '{"detail":"The image exceeds the supported 64 MB input limit."}'), 'The image exceeds the supported 64 MB input limit.');
  assert.match(api.errorMessageFromResponse(422, 'not json at all'), /could not be processed/);
  assert.match(api.errorMessageFromResponse(415, ''), /supported image file/);
  assert.match(api.errorMessageFromResponse(500, ''), /could not be completed/);
  assert.match(api.errorMessageFromResponse(500, '{"detail":42}'), /could not be completed/);
});

test('a saved difference image is decoded from its data URI without fetch, so the packaged CSP is not loosened (DEVOPS-1)', async () => {
  const bytes = api.dataUriToBlob('data:image/png;base64,iVBORw==');
  assert.equal(bytes.type, 'image/png');
  assert.deepEqual([...new Uint8Array(await bytes.arrayBuffer())], [0x89, 0x50, 0x4e, 0x47]);
  assert.throws(() => api.dataUriToBlob('https://example.com/a.png'), /not an image data URI/);
  assert.doesNotMatch(wireSource, /fetch\([^)]*difference_png/);
  assert.match(wireSource, /saveBlob\(T\.dataUriToBlob\(S\.res\.difference_png\)/);
});
