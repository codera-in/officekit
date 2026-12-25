import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';
import vm from 'node:vm';
import { mediaCodeSource, mediaPreviewCodeSource } from '../scripts/build-app-ui.mjs';

// The Media Toolkit behaviours of 1.0.190 that the redesigned window had lost and that were put back on 2026-12-25
// (ledger: docs/parity/test-migration/browser-media-audio-dictation.md › Gaps 1 to 4). The page is ui/wire/media.js, one
// closure inside the bundle's start-up, so each function tested here is cut out of that file by name and run on the real
// rules (cut by the build from assets/officekit-media.js and assets/officekit-media-preview.js) and the real wording
// (ui/data/media.js). A function that is renamed or moved fails its cut by name.
const read = path => fs.readFileSync(new URL(`../${path}`, import.meta.url), 'utf8');
const wire = read('ui/wire/media.js');
const cut = (pattern, what) => { const found = wire.match(pattern)?.[0]; assert.ok(found, `${what} is in ui/wire/media.js`); return found; };
const fn = name => cut(new RegExp(`\\n  (?:async )?function ${name}\\([^)]*\\)\\{[\\s\\S]*?\\n  \\}`), name);
const line = (start, what) => cut(new RegExp(`\\n  ${start.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}[^\\n]*`), what);
const plain = x => JSON.parse(JSON.stringify(x));

const MC = vm.runInNewContext(`${mediaCodeSource(read('assets/officekit-media.js'))}\nOfficeKitMediaCode`, {});
const previewSource = mediaPreviewCodeSource(read('assets/officekit-media-preview.js'));
const MP = vm.runInNewContext(`${previewSource}\nOfficeKitMediaPreviewCode`, {});
const mediaWindow = {};
vm.runInNewContext(read('ui/data/media.js'), { window: mediaWindow });
const M = mediaWindow.OfficeKitMedia;

/* ── Gap 1: what a preview learned about a file ── */
test('the preview rules are 1.0.190\'s own, cut by the build, and a change to them stops the build by name', () => {
  assert.deepEqual(plain(MP.SIZES), { thumb: 128, large: 512, viewer: 2048 });
  assert.equal(MP.NOTE, 'Preview only; the original is not changed');
  assert.equal(MP.describe({ name: 'IMG_7469.HEIC' }, { status: 'ready', width: 4032, height: 3024 }, '2.4 MB'), '2.4 MB · 4032 × 3024 px');
  assert.equal(MP.describe({ name: 'holiday.mp4' }, { status: 'ready', width: 1920, height: 1080, durationSeconds: 84.4 }, '50.5 MB'), '50.5 MB · 1920 × 1080 · 1:24');
  assert.equal(MP.describe({ name: 'interview.m4a' }, { status: 'ready', durationSeconds: 728.2 }, '6.7 MB'), '6.7 MB · 12:08');
  assert.equal(MP.describe({ name: 'invoice.pdf' }, { status: 'ready', pageCount: 3 }, '1.1 MB'), '1.1 MB · 3 pages');
  assert.equal(MP.describe({ name: 'secret.pdf' }, { status: 'locked' }, '90.0 KB'), '90.0 KB · password protected');
  assert.equal(MP.describe({ name: 'scan.jxl' }, { status: 'none' }, '1.1 MB'), '1.1 MB · preview unavailable');
  assert.equal(MP.describe({ name: 'scan.jxl' }, { status: 'loading' }, '1.1 MB'), '1.1 MB');
  // The service's answer is checked before anything of it is shown.
  assert.equal(MP.parseBody({ kind: 'image', width: 40001, height: 1, contentType: 'image/png', dataBase64: 'AAAA' }, 'image'), null);
  assert.equal(MP.parseBody({ kind: 'image', width: 1, height: 1, contentType: 'text/html', dataBase64: 'AAAA' }, 'image'), null);
  assert.equal(MP.parseBody({ kind: 'pdf', pageCount: 0, contentType: 'image/png', dataBase64: 'AAAA' }, 'pdf'), null);
  assert.equal(MP.parseBody({ kind: 'audio', durationSeconds: -1, peaks: [1] }, 'audio'), null);
  const asset = read('assets/officekit-media-preview.js');
  assert.throws(() => mediaPreviewCodeSource(asset.replace('password protected', 'locked')), /build-app-ui: the Media Toolkit preview rules could not be cut out of assets\/officekit-media-preview\.js \(it no longer answers as 1\.0\.190 did\)/);
  assert.throws(() => mediaPreviewCodeSource(asset.replace('function parseBody(', 'function readBody(')), /“function parseBody\(” … “function create\(” is missing/);
  assert.ok(read('dist-ui/assets/officekit-app.js').includes(previewSource), 'the shipped bundle carries the cut');
});

// The page's own preview requests (ask) and the line under a file (lookText), on a service that answers what the test says.
function previews(answers, { here = () => true } = {}) {
  const asked = [], painted = [];
  const R = { files: [] };
  const api = vm.runInNewContext(`(() => { ${line('const MP=OfficeKitMediaPreviewCode,', 'the preview state')}\n${fn('ask')}\n${line('const lookOf=', 'lookOf')}\n${line('const lookText=', 'lookText')}\nreturn { ask, lookOf, lookText, LOOKS, PAGES, idle: () => looking }; })()`, {
    OfficeKitMediaPreviewCode: MP, R, here, encodeURIComponent, Promise, Math, Object, Error,
    kindOfFile: f => M.kindOf(MC, f.name),
    OfficeKitApi: { url: path => `http://127.0.0.1:1${path}` },
    window: { fetch: async url => { const path = url.replace('http://127.0.0.1:1/api/media-previews/', ''); asked.push(path); const a = answers(path);
      if (a === 'offline') throw new TypeError('Failed to fetch');
      return typeof a === 'number' ? { ok: false, status: a, json: async () => ({ detail: 'No preview is available for this file type.' }) } : { ok: true, status: 200, json: async () => a }; } },
    paintLook: f => painted.push(f.name),
  });
  return { ...api, R, asked, painted };
}
const picture = { kind: 'image', width: 4032, height: 3024, contentType: 'image/png', dataBase64: 'AAAA' };
const file = (id, name, size = 1000) => ({ id, name, size_bytes: size, selectionId: 'sel 1' });

test('a file\'s preview is asked for once per size, page and frame, one request at a time, and never for a file that left the batch', async () => {
  const pdf = file('p/1', 'invoice.pdf'), video = file('v1', 'holiday.mp4'), photo = file('i1', 'beach.png'), gone = file('g1', 'gone.png');
  const page = previews(path => /^sel%201\/p%2F1/.test(path) ? { kind: 'pdf', width: 595, height: 842, contentType: 'image/jpeg', dataBase64: 'AAAA', pageCount: 3 } : /v1/.test(path) ? { kind: 'video', width: 1920, height: 1080, durationSeconds: 84.4, contentType: 'image/png', dataBase64: 'AAAA' } : picture);
  page.R.files = [pdf, video, photo];
  const first = page.ask(photo, 640);
  assert.equal(first.status, 'loading');
  assert.equal(page.ask(photo, 640), first, 'the same entry, not a second request');
  page.ask(pdf, 640); page.ask(pdf, 640, { page: 2 }); page.ask(pdf, 2048, { page: 3 }); page.ask(video, 640); page.ask(video, 2048, { position: 60 }); page.ask(video, 2048, { position: 10 });
  page.ask(photo, 2048, { page: 9, position: 60 }); // a picture has no page and no frame
  page.ask(gone, 640);
  await page.idle();
  assert.deepEqual(page.asked, ['sel%201/i1?size=640', 'sel%201/p%2F1?size=640', 'sel%201/p%2F1?size=640&page=2', 'sel%201/p%2F1?size=2048&page=3', 'sel%201/v1?size=640', 'sel%201/v1?size=2048&position=60', 'sel%201/v1?size=2048', 'sel%201/i1?size=2048']);
  assert.equal(first.status, 'ready');
  assert.equal(first.src, 'data:image/png;base64,AAAA');
  assert.deepEqual([first.width, first.height], [4032, 3024]);
  assert.equal(page.ask(pdf, 640).pageCount, 3);
  // Only what is on the page is painted again: the 640 px copies, not the viewer's.
  assert.deepEqual(page.painted, ['beach.png', 'invoice.pdf', 'invoice.pdf', 'holiday.mp4']);
  assert.equal(page.ask(gone, 640).status, 'loading', 'a file that left the batch is asked again if it comes back, not remembered as having no preview');
});

test('a locked PDF, a refused preview, an answer of the wrong kind and markup in the picture are each said or left out, never drawn', async () => {
  const answers = {
    locked: { kind: 'pdf', locked: true }, refused: 415, down: 'offline', wrong: { ...picture, kind: 'video' }, svg: { ...picture, contentType: 'image/svg+xml' },
    markup: { ...picture, dataBase64: 'AAAA"><script>alert(1)</script>' }, sound: { kind: 'audio', durationSeconds: 728.2, peaks: [10, 60, 100] }, loud: { kind: 'audio', durationSeconds: 5, peaks: [10, 600] },
  };
  const page = previews(path => answers[path.split('/')[1].split('?')[0]]);
  const files = { locked: file('locked', 'secret.pdf', 90000), refused: file('refused', 'scan.jxl', 1100000), down: file('down', 'a.png'), wrong: file('wrong', 'b.png'), svg: file('svg', 'c.png'), markup: file('markup', 'd.png'),
    sound: file('sound', 'interview.m4a', 6700000), loud: file('loud', 'loud.wav') };
  page.R.files = Object.values(files);
  const got = Object.fromEntries(Object.entries(files).map(([k, f]) => [k, page.ask(f, 640)]));
  await page.idle();
  assert.deepEqual(Object.fromEntries(Object.entries(got).map(([k, e]) => [k, e.status])), { locked: 'locked', refused: 'none', down: 'none', wrong: 'none', svg: 'none', markup: 'none', sound: 'ready', loud: 'none' });
  assert.equal(Object.values(got).filter(e => e.src).length, 0, 'nothing that is not a PNG or JPEG in base64 becomes a picture');
  assert.deepEqual(plain(got.sound.peaks), [10, 60, 100]);
  assert.equal(page.lookText(files.locked, '90.0 KB'), '90.0 KB · password protected');
  assert.equal(page.lookText(files.refused, '1.1 MB'), '1.1 MB · preview unavailable');
  assert.equal(page.lookText(files.sound, '6.7 MB'), '6.7 MB · 12:08');
  assert.equal(page.lookText(files.locked, ''), 'password protected', 'a file with no known size still says what was learned');
});

test('nothing is asked for while another page is on screen, and the line under a file waits for its preview', async () => {
  let here = false;
  const page = previews(() => picture, { here: () => here });
  const photo = file('i1', 'beach.png');
  page.R.files = [photo];
  assert.equal(page.lookText(photo, '1.0 KB'), '1.0 KB');
  await page.idle();
  assert.deepEqual(page.asked, []);
  here = true;
  assert.equal(page.lookText(photo, '1.0 KB'), '1.0 KB');
  await page.idle();
  assert.deepEqual(page.asked, ['sel%201/i1?size=640']);
  assert.equal(page.lookText(photo, '1.0 KB'), '1.0 KB · 4032 × 3024 px');
  // A PDF's page under its picture is the page the person stepped to.
  page.PAGES.set('sel 1/i1', 2);
  assert.equal(page.lookOf(photo).status, 'ready', 'a picture has one page whatever was stepped');
});

/* ── Gap 2: the Advanced settings box ── */
test('the JSON box becomes the settings only when it is a JSON object; otherwise the last settings stay and the box is marked', () => {
  const R = { options: { quality: 82, preserveMetadata: false }, jsonBad: false, jsonText: '', status: 'old', finished: true };
  const api = vm.runInNewContext(`(() => { ${fn('jsonEdited')}\n${line('const jsonShown=', 'jsonShown')}\n${line('const settingsProblem=', 'settingsProblem')}\nreturn { jsonEdited, jsonShown, settingsProblem }; })()`, { R, JSON, Array, M, MC });
  assert.equal(api.jsonShown(), JSON.stringify({ quality: 82, preserveMetadata: false }, null, 1));
  api.jsonEdited('{"quality": 64, "preserveMetadata": true}');
  assert.deepEqual(plain(R.options), { quality: 64, preserveMetadata: true });
  assert.deepEqual([R.jsonBad, R.status, R.finished], [false, '', false]);
  assert.equal(api.settingsProblem('image-optimize'), '');
  for (const text of ['{"quality": 64,', '[1]', 'null', '7', '"x"', '']) {
    api.jsonEdited(text);
    assert.equal(R.jsonBad, true, text);
    assert.deepEqual(plain(R.options), { quality: 64, preserveMetadata: true }, 'what was valid last is kept, and is not sent while the box is wrong');
    assert.equal(api.jsonShown(), text, 'the box keeps what was typed when the page is drawn again');
    assert.equal(api.settingsProblem('image-optimize'), 'Operation settings must be a valid JSON object.');
  }
  api.jsonEdited('{"quality": 640}');
  assert.equal(R.jsonBad, false);
  assert.equal(api.settingsProblem('image-optimize'), 'Quality must be between 1 and 100.');
});

test('a job is not sent while the JSON box is not valid, and a field or another task makes it valid again', () => {
  const guard = cut(/\n    if\(R\.jsonBad\)\{ say\('Operation settings must be a valid JSON object\.','bad'\); return; \}/, 'run stops on a box that is not JSON');
  assert.ok(wire.indexOf(guard) > wire.indexOf('\n  async function run(') && wire.indexOf(guard) < wire.indexOf("'The media job could not be submitted.'"), 'before the job is submitted');
  for (const name of ['setOp', 'selectKind']) assert.match(name === 'setOp' ? line('function setOp(', 'setOp') : fn('selectKind'), /R\.jsonBad=false/, `${name} leaves a broken box behind`);
});
