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

/* ── Gap 3: "Show in Finder" on the bar's filled button (ui/wire/results.js), run whole on a stand-in bar ── */
function savedState() {
  const listeners = {}, timers = [], revealed = [];
  const button = (id, label, primary) => {
    const b = { id, hidden: false, disabled: false, primary, _html: `<span>${label}</span>`, hasAttribute: () => false, getAttribute: () => null, title: '',
      get innerHTML() { return this._html; }, set innerHTML(v) { this._html = v; }, get textContent() { return this._html.replace(/<[^>]*>/g, ''); },
      classList: { contains: c => c === 'btn' || (c === 'primary' && b.primary) },
      matches: sel => sel === '#abar .btn', closest: sel => (/#abar|button,a/.test(sel) ? b : null), contains: x => x === b };
    return b;
  };
  const bar = { buttons: [] }, win = { saved: false };
  const spec = { id: 'media_toolkit' };
  const page = {
    st: { view: 'tool', spec }, SAVED_TEST: null, lastPress: null, performance: { now: () => 0 }, Blob, URL, TextEncoder, btoa, String, Uint8Array, Promise, Error, queueMicrotask: fn => timers.push(fn),
    setTimeout: fn => { timers.push(fn); return 0; }, OfficeKitHelper: { limit: () => () => {} }, OfficeKitApi: { url: p => p }, navigator: {},
    ico: () => '', esc: s => s, isCopyEl: el => /^\s*copy\b/i.test(el.textContent), copyMorph() {},
    $: sel => (sel === '#abar' ? { classList: { contains: () => true } } : sel === '#win' ? { classList: { toggle: (c, on) => { win.saved = on; } } } : sel === '#status' ? { textContent: '', className: '', innerHTML: '' } : null),
    $$: () => bar.buttons.filter(b => b.primary),
    ownBar() {}, bar() {}, show() {}, toast() {},
    document: { addEventListener: (type, fn) => { (listeners[type] ||= []).push(fn); } },
  };
  page.window = { fetch: async () => null, __TAURI__: { core: { invoke: async (cmd, args) => { if (cmd === 'result_reveal') { revealed.push(1); return null; } return { state: 'saved', name: args.suggestedName }; } } } };
  vm.createContext(page);
  vm.runInContext(`${read('ui/wire/results.js')}\n;globalThis.resultSave=resultSave;globalThis.savedState=()=>({spec:SAVED.spec,shown:savedShown()});`, page);
  const run = () => { while (timers.length) timers.shift()(); };
  const press = b => { const e = { target: b, preventDefault() {}, stopImmediatePropagation() {} }; for (const fn of listeners.click) fn(e); };
  return { page, bar, button, press, run, revealed, save: async () => { await page.resultSave(new Blob(['x']), 'first_prepared.webp'); run(); }, state: () => page.savedState(), redraw: () => { page.ownBar(); run(); } };
}

test('a saved file turns the bar\'s Download into Show in Finder until another bar button is pressed; Copy keeps it', async () => {
  const s = savedState();
  const download = s.button('b-act', 'Download 2 images', true);
  s.bar.buttons = [download];
  s.press(download);
  await s.save();
  assert.equal(download.textContent, 'Show in Finder');
  assert.equal(s.state().shown, true);
  // Copy beside it changes nothing.
  const copy = s.button('b-dl', 'Copy text', false);
  s.bar.buttons = [copy, download];
  s.press(copy);
  assert.equal(s.state().shown, true);
  s.press(download);
  assert.equal(s.revealed.length, 1, 'the relabelled button shows the saved file');
  // The page puts Retry in the bar (the Download is gone); pressing it ends the saved state, so the Download that
  // comes after the retry stays a download.
  const retry = s.button('b-act', 'Retry second.png', false);
  s.bar.buttons = [retry];
  s.redraw();
  assert.equal(s.state().spec !== null, true, 'still the saved file\'s page until something is pressed');
  s.press(retry);
  assert.equal(s.state().spec, null);
  const again = s.button('b-act', 'Download image', true);
  s.bar.buttons = [again];
  s.redraw();
  assert.equal(again.textContent, 'Download image');
  assert.ok(!s.state().shown);
});

/* ── Gap 4: a job with only a link or only the Screenshot Editor's edited copy ── */
test('what a job was given by link or as an edited copy stays known, by host and file name only, while the job is on screen', () => {
  const R = { running: false, finished: false, items: [], sent: null };
  const api = vm.runInNewContext(`(() => { ${line('const sentOf=', 'sentOf')}\n${line('const jobShown=', 'jobShown')}\nreturn { sentOf, jobShown }; })()`, { R, String });
  assert.equal(api.sentOf(null, null), null, 'a job of files only keeps nothing');
  const grant = { importId: 'imp1', host: 'example.org', contentType: 'image/webp', sizeBytes: 5, expiresInSeconds: 300 };
  const staged = { stagingId: '11111111-1111-4111-8111-111111111111', filename: 'Screenshot.png', sizeBytes: 9, expiresInSeconds: 300 };
  assert.deepEqual(plain(api.sentOf(grant, null)), { link: { host: 'example.org' }, staged: null }, 'the one-use grant id is not kept');
  assert.deepEqual(plain(api.sentOf(null, staged)), { link: null, staged: { filename: 'Screenshot.png' } }, 'the staging id is not kept');
  assert.deepEqual(plain(api.sentOf(grant, staged)), { link: { host: 'example.org' }, staged: { filename: 'Screenshot.png' } });
  assert.equal(api.jobShown(), false);
  R.running = true;
  assert.equal(api.jobShown(), true, 'while it runs');
  Object.assign(R, { running: false, finished: true });
  assert.equal(api.jobShown(), false, 'a job that ended with nothing to show');
  R.items = [{ state: 'ready' }];
  assert.equal(api.jobShown(), true, 'when it has ended with a result');
  R.finished = false;
  assert.equal(api.jobShown(), false, 'not once the tasks are being changed');
});

test('the page is not the empty drop zone while a job is on screen, and the link is remembered before it is given up', () => {
  const page = fn('prepareHTML');
  assert.match(page, /present=R\.files\.length\|\|R\.link\|\|R\.staged\|\|jobShown\(\)/);
  const runs = wire.slice(wire.indexOf('\n  async function run('), wire.indexOf('\n  const itemKind='));
  const kept = runs.indexOf('R.sent=sentOf(R.link,R.staged); R.staged=null;'), given = runs.indexOf('R.link=null; R.url=\'\'; R.linkMsg=\'One-use link grant submitted.');
  assert.ok(kept > runs.indexOf("'The media job could not be submitted.'") && kept < given, 'after the job is accepted, before the link leaves the batch');
  assert.match(runs, /if\(!retryFileId\) R\.sent=null;/, 'a new job starts without the last one\'s link; a retry of one file keeps it');
  assert.match(fn('doneHTML'), /R\.files\.length\?'<a class="link" data-fi="again">Change the tasks and run again<\/a> · ':''/, 'nothing to run again without a file');
});

test('the Media Toolkit\'s Download is for the copies not saved yet, so it ends the saved state before it is drawn', () => {
  const at = wire.indexOf('if(n){ savedEnd(); btns.push({l:n>1?`Download ${n} ${many}`:`Download ${noun}`');
  assert.ok(at > wire.indexOf("if(R.finished&&R.items.length){ const n=savable().length") && at < wire.indexOf("return ownBar(st0,btns,"), 'in the finished bar, before the bar is drawn');
});
