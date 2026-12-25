import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';
import vm from 'node:vm';
import { mediaCodeSource } from '../scripts/build-app-ui.mjs';

// The Media Toolkit behaviours of 1.0.190 that the redesigned window had lost and that were put back on 2026-12-25
// (ledger: docs/parity/test-migration/node-media-images-dictation.md › Gaps › Media, audio and meetings: preset zones,
// saved pipelines, the Windows drop target, "Latest outcome"). The page is ui/wire/media.js, one closure inside the
// bundle's start-up, so each function tested here is cut out of that file by name and run on the real rules (cut by the
// build from assets/officekit-media.js) and the real wording (ui/data/media.js). A function that is renamed or moved
// fails its cut by name.
const read = path => fs.readFileSync(new URL(`../${path}`, import.meta.url), 'utf8');
const wire = read('ui/wire/media.js');
const cut = (pattern, what) => { const found = wire.match(pattern)?.[0]; assert.ok(found, `${what} is in ui/wire/media.js`); return found; };
const fn = name => cut(new RegExp(`\\n  (?:async )?function ${name}\\([^)]*\\)\\{[\\s\\S]*?\\n  \\}`), name);
const line = (start, what) => cut(new RegExp(`\\n  ${start.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}[^\\n]*`), what);
const one = name => line(`function ${name}(`, name); // a function written on one line
const plain = x => JSON.parse(JSON.stringify(x));

const MC = vm.runInNewContext(`${mediaCodeSource(read('assets/officekit-media.js'))}\nOfficeKitMediaCode`, {});
const mediaWindow = {};
vm.runInNewContext(read('ui/data/media.js'), { window: mediaWindow });
const M = mediaWindow.OfficeKitMedia;

/* ── the window's drop target: Windows counts in physical pixels ── */
// The whole drop-target block (its helpers and syncDrop), on a page whose Prepare area is where the test says.
function dropTarget({ platform = 'MacIntel', userAgent = 'Mozilla/5.0 (Macintosh)', ratio = 2, box = { left: 10.5, top: 20, width: 800, height: 600 }, tab = 'Prepare', running = false, zones = [], view = { left: 0, top: 0, right: 4000, bottom: 4000 } } = {}) {
  const calls = [], R = { tab, running, dropOn: null }, screen = { devicePixelRatio: ratio };
  const block = cut(/\n  \/\* ── the window's drop target[\s\S]*?\n  function syncDrop\(\)\{[\s\S]*?\n  \}/, 'the drop target block');
  const rect = b => ({ ...b, right: b.left + b.width, bottom: b.top + b.height });
  const syncDrop = vm.runInNewContext(`(() => { ${block}\nreturn syncDrop; })()`, {
    R, Math, Promise, JSON,
    navigator: { platform, userAgent }, window: screen,
    nativeInvoke: () => async (command, args) => { calls.push([command, plain(args)]); },
    unlocked: () => true, here: () => true,
    $: selector => selector === '#scroll' ? { getBoundingClientRect: () => view } : { getBoundingClientRect: () => rect(box) },
    $$: () => zones.map(z => ({ dataset: { zoneId: z.id }, classList: { contains: () => z.on !== false }, getBoundingClientRect: () => rect(z.box) })),
  });
  return { syncDrop, calls, R, screen };
}

test('the drop target is sent in physical pixels on Windows and in points on macOS and Linux', () => {
  const mac = dropTarget();
  mac.syncDrop();
  assert.deepEqual(mac.calls, [['media_toolkit_drop_set_enabled', { enabled: true, x: 10.5, y: 20, width: 800, height: 600, targets: [] }]]);

  const windows = dropTarget({ platform: 'Win32', userAgent: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64)', ratio: 1.5 });
  windows.syncDrop();
  assert.deepEqual(windows.calls[0][1], { enabled: true, x: 15.75, y: 30, width: 1200, height: 900, targets: [] }, 'the rectangle times the pixel ratio');

  // WebView2 names Windows in the user agent even when the platform string is empty.
  const agentOnly = dropTarget({ platform: '', userAgent: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) Edg/120', ratio: 2 });
  agentOnly.syncDrop();
  assert.deepEqual([agentOnly.calls[0][1].x, agentOnly.calls[0][1].width], [21, 1600]);

  const noRatio = dropTarget({ platform: 'Win32', ratio: 0 });
  noRatio.syncDrop();
  assert.equal(noRatio.calls[0][1].width, 800, 'a missing pixel ratio counts as 1');

  const linux = dropTarget({ platform: 'Linux x86_64', userAgent: 'Mozilla/5.0 (X11; Linux x86_64)', ratio: 2 });
  linux.syncDrop();
  assert.equal(linux.calls[0][1].width, 800);
});

test('the same drop target is not sent twice, a new pixel ratio sends it again, and a running job turns it off', () => {
  const page = dropTarget({ platform: 'Win32', ratio: 1 });
  page.syncDrop(); page.syncDrop();
  assert.equal(page.calls.length, 1);
  // The window moves to a display with another scale: the same CSS rectangle is other pixels.
  page.screen.devicePixelRatio = 2;
  page.syncDrop();
  assert.equal(page.calls.length, 2, 'what was sent for another scale is not taken for the current one');
  assert.deepEqual([page.calls[1][1].x, page.calls[1][1].width], [21, 1600]);
  const busy = dropTarget({ running: true });
  busy.R.dropOn = 'something';
  busy.syncDrop();
  assert.deepEqual(busy.calls, [['media_toolkit_drop_set_enabled', { enabled: false, x: null, y: null, width: null, height: null, targets: [] }]]);
});

/* ── saved pipelines ── */
const PIPE = { id: 'p1', name: 'Web images', media: 'image', operations: [{ operationId: 'image-resize', options: { maxWidth: 1600 } }, { operationId: 'image-strip-metadata', options: {} }], outputNameTemplate: '{name}_web.{ext}', state: 'paused' };
const available = (...off) => id => ({ id, label: id, available: !off.includes(id) });
// The pipeline rules of the page (pipeReady, usePipe, dropPipe, pipeFits) and what a file is given to do (operationsFor).
function pipes({ R = {}, op = available() } = {}) {
  const state = { pipe: null, kind: 'video', opId: 'video-optimize', options: { quality: 'higher' }, drafts: {}, defaults: {}, caps: {}, finished: true, jsonBad: true, ...R };
  const api = vm.runInNewContext(`(() => { ${line('const pipeReady=', 'pipeReady')}\n${one('usePipe')}\n${one('dropPipe')}\n${one('pipeFits')}\n${one('remember')}\n${fn('selectKind')}\n${line('const startOptions=', 'startOptions')}\n${fn('operationsFor')}\nreturn { pipeReady, usePipe, dropPipe, pipeFits, operationsFor }; })()`, {
    R: state, MC, M, op, Array, Error, JSON,
    clone: x => JSON.parse(JSON.stringify(x)),
    kindOfFile: f => M.kindOf(MC, f.name),
  });
  return { ...api, R: state };
}

test('a pipeline is usable only when every step can run on this Mac', () => {
  const page = pipes({ op: available('image-crop') });
  assert.equal(page.pipeReady(PIPE), true);
  assert.equal(page.pipeReady({ ...PIPE, operations: [...PIPE.operations, { operationId: 'image-crop', options: {} }] }), false, 'one step this Mac cannot run');
  assert.equal(page.pipeReady({ ...PIPE, operations: [] }), false);
  assert.equal(page.pipeReady({ ...PIPE, operations: 'image-resize' }), false);
  assert.equal(page.pipeReady(null), false);
  assert.equal(pipes({ op: () => null }).pipeReady(PIPE), false, 'an operation the service no longer lists');
});

test('a selected pipeline gives every file all its steps, and clearing it gives the remembered task back', () => {
  const page = pipes();
  page.usePipe(PIPE);
  assert.deepEqual([page.R.kind, page.R.opId, page.R.finished, page.R.jsonBad], ['image', 'image-resize', false, false]);
  assert.deepEqual(plain(page.R.drafts.video), { opId: 'video-optimize', options: { quality: 'higher' } }, 'the task that was on screen is remembered');
  assert.notEqual(page.R.pipe, PIPE, 'a copy: nothing done on the page changes the saved pipeline');
  const steps = page.operationsFor({ name: 'photo.png' });
  assert.deepEqual(plain(steps), PIPE.operations);
  steps[0].options.maxWidth = 1;
  assert.equal(page.R.pipe.operations[0].options.maxWidth, 1600, 'each file gets its own copy of the steps');
  // Using another pipeline does not take the first one's step for the remembered task.
  page.usePipe({ ...PIPE, id: 'p2', media: 'video', operations: [{ operationId: 'video-mute', options: {} }] });
  assert.deepEqual(plain(page.R.drafts.video), { opId: 'video-optimize', options: { quality: 'higher' } });
  assert.equal(page.R.drafts.image, undefined);
  page.dropPipe();
  assert.equal(page.R.pipe, null);
  assert.deepEqual([page.R.kind, page.R.opId], ['video', 'video-optimize']);
  assert.deepEqual(plain(page.R.options), { quality: 'higher' });
  assert.deepEqual(plain(page.operationsFor({ name: 'clip.mp4' })), [{ operationId: 'video-optimize', options: { quality: 'higher' } }]);
});

test('files of another kind do not fit a pipeline', () => {
  const page = pipes();
  assert.doesNotThrow(() => page.pipeFits(PIPE, { files: [{ name: 'a.png' }, { name: 'b.HEIC' }] }));
  assert.throws(() => page.pipeFits(PIPE, { files: [{ name: 'a.png' }, { name: 'wrong.pdf' }] }), { message: 'The pinned pipeline does not match every dropped file.' });
  assert.throws(() => page.pipeFits(PIPE, { files: [{ name: 'notes.txt' }] }), { message: 'The pinned pipeline does not match every dropped file.' });
});

// The pipeline pinned to a trigger, read from a service that answers what the test says.
function pinned({ bindings, list = [PIPE], op = available(), fail = null }) {
  const asked = [];
  const api = vm.runInNewContext(`(() => { ${line('const pipeReady=', 'pipeReady')}\n${fn('pinnedPipeline')}\n${fn('clipboardPipeline')}\nreturn { pinnedPipeline, clipboardPipeline }; })()`, {
    Array, Error, op, loadCaps: async () => {},
    api: async (path, init, fallback) => { asked.push(path); if (fail === path) throw Error(fallback); return { json: async () => (path === '/api/media-pipeline-triggers' ? bindings : list) }; },
  });
  return { ...api, asked };
}

test('a drop and ⌃⇧C each read their own pinned pipeline, and one that cannot run is refused in words', async () => {
  const none = pinned({ bindings: { clipboard: 'p1' } });
  assert.equal(await none.pinnedPipeline('drop-zone'), null);
  assert.deepEqual(none.asked, ['/api/media-pipeline-triggers'], 'the pipelines are not read when nothing is pinned');
  assert.equal(await pinned({ bindings: null }).pinnedPipeline('drop-zone'), null);

  const both = pinned({ bindings: { 'drop-zone': 'p1', clipboard: 'p9' }, list: [PIPE, { ...PIPE, id: 'p9', name: 'Clipboard' }] });
  assert.equal((await both.pinnedPipeline('drop-zone')).name, 'Web images');
  assert.equal((await both.clipboardPipeline()).name, 'Clipboard');

  const says = (page, message, trigger = 'drop-zone') => assert.rejects(page.pinnedPipeline(trigger), { message });
  await says(pinned({ bindings: { 'drop-zone': 'gone' } }), 'The pinned media pipeline is unavailable or has unsupported steps.');
  await says(pinned({ bindings: { 'drop-zone': 'p1' }, list: { detail: 'not a list' } }), 'The pinned media pipeline is unavailable or has unsupported steps.');
  await says(pinned({ bindings: { 'drop-zone': 'p1' }, op: available('image-resize') }), 'The pinned media pipeline is unavailable or has unsupported steps.');
  await says(pinned({ bindings: { 'drop-zone': 'p1' }, fail: '/api/media-pipeline-triggers' }), 'Saved media trigger settings could not be read.');
  await says(pinned({ bindings: { 'drop-zone': 'p1' }, fail: '/api/media-pipelines' }), 'The pinned media pipeline could not be loaded.');
  // A drop may be pinned to any kind; ⌃⇧C only to pictures.
  const video = { bindings: { 'drop-zone': 'v', clipboard: 'v' }, list: [{ ...PIPE, id: 'v', media: 'video' }] };
  assert.equal((await pinned(video).pinnedPipeline('drop-zone')).media, 'video');
  await assert.rejects(pinned(video).clipboardPipeline(), { message: 'The pinned clipboard pipeline must contain image operations.' });
});

// A drop on the window (dropped), with the page's own pipeline rules and a service that answers what the test says.
function dropper({ pin = null, files, batch = [], running = false, pinError = null }) {
  const R = { running, files: batch.slice(), pipe: null, kind: 'image', opId: 'image-optimize', options: {}, drafts: {}, left: '' }, log = [];
  const dropped = vm.runInNewContext(`(() => { ${one('usePipe')}\n${one('pipeFits')}\n${one('remember')}\n${fn('dropped')}\nreturn dropped; })()`, {
    R, Error,
    clone: x => JSON.parse(JSON.stringify(x)),
    kindOfFile: f => M.kindOf(MC, f.name),
    release: id => log.push(['release', id]),
    say: (text, tone) => log.push(['say', text, tone || '']),
    pinnedPipeline: async trigger => { log.push(['pinned?', trigger]); if (pinError) throw Error(pinError); return pin; },
    manifest: async sel => { log.push(['manifest', sel.id]); return { files }; },
    accept: async (sel, options) => { log.push(['accept', sel.id, Object.keys(options).sort().join()]); if (options.append) R.files.push(...files); else R.files = files.slice(); return files.length; },
    run: async () => { log.push(['run', R.pipe && R.pipe.name, R.files.map(f => f.name).join()]); },
  });
  return { dropped, R, log };
}

test('a drop runs the pipeline pinned to it on the dropped files, and without a pin it is added to the batch as before', async () => {
  const page = dropper({ pin: PIPE, files: [{ id: 'f1', name: 'photo.png' }, { id: 'f2', name: 'second.jpg' }], batch: [{ id: 'old', name: 'old.pdf' }] });
  await page.dropped({ id: 'drop1' });
  assert.deepEqual(page.log, [['pinned?', 'drop-zone'], ['manifest', 'drop1'], ['accept', 'drop1', 'read'], ['say', '2 files dropped on the pinned pipeline. Preparing separate local copies…', ''], ['run', 'Web images', 'photo.png,second.jpg']],
    'the dropped files replace the batch, read once, and the job starts');
  assert.deepEqual([page.R.kind, page.R.opId], ['image', 'image-resize']);

  const one = dropper({ pin: PIPE, files: [{ id: 'f1', name: 'photo.png' }] });
  await one.dropped({ id: 'drop1' });
  assert.equal(one.log.find(x => x[0] === 'say')[1], '1 file dropped on the pinned pipeline. Preparing separate local copies…');

  const plainDrop = dropper({ files: [{ id: 'f1', name: 'photo.png' }], batch: [{ id: 'old', name: 'old.pdf' }] });
  await plainDrop.dropped({ id: 'drop2' });
  assert.deepEqual(plainDrop.log, [['pinned?', 'drop-zone'], ['accept', 'drop2', 'append'], ['say', '1 dropped file added to the batch. The originals will not be modified.', '']]);
  assert.equal(plainDrop.R.pipe, null);
  assert.equal(plainDrop.R.files.length, 2);
});

test('a drop the pinned pipeline cannot take keeps the batch, gives back only the dropped files and starts nothing', async () => {
  const batch = [{ id: 'old', name: 'existing.png' }];
  const wrong = dropper({ pin: PIPE, files: [{ id: 'f1', name: 'wrong.pdf' }], batch });
  await wrong.dropped({ id: 'drop1' });
  assert.deepEqual(wrong.log, [['pinned?', 'drop-zone'], ['manifest', 'drop1'], ['release', 'drop1'], ['say', 'The pinned pipeline does not match every dropped file.', 'bad']]);
  assert.deepEqual(plain(wrong.R.files), batch);
  assert.equal(wrong.R.pipe, null, 'the pipeline is not left selected');

  const unreadable = dropper({ pinError: 'The pinned media pipeline is unavailable or has unsupported steps.', files: [{ id: 'f1', name: 'a.png' }], batch });
  await unreadable.dropped({ id: 'drop1' });
  assert.deepEqual(unreadable.log, [['pinned?', 'drop-zone'], ['release', 'drop1'], ['say', 'The pinned media pipeline is unavailable or has unsupported steps.', 'bad']]);
  assert.deepEqual(plain(unreadable.R.files), batch);

  const busy = dropper({ pin: PIPE, files: [{ id: 'f1', name: 'a.png' }], batch, running: true });
  await busy.dropped({ id: 'drop1' });
  assert.deepEqual(busy.log, [['release', 'drop1'], ['say', 'Wait for the current job to finish before adding files.', '']], 'nothing is read while a job runs');
});

// The Saved pipelines card and the line on Prepare, drawn from what the service saved.
function pipeCards({ recipes, R = {}, op = available(), steps = ['image-optimize'], watches = [] }) {
  const state = { pipe: null, running: false, ...R };
  return vm.runInNewContext(`(() => { ${line('const pipeReady=', 'pipeReady')}\n${line('const pipeLine=', 'pipeLine')}\n${line('const pipeHTML=', 'pipeHTML')}\n${fn('pipesHTML')}\nreturn { card: pipesHTML(), bar: pipeHTML() }; })()`, {
    R: state, AU: { recipes, steps, watches }, op, esc, Array, String,
    ico: name => `<svg data-ico="${name}"></svg>`,
    autoName: id => ({ 'image-resize': 'Resize', 'image-strip-metadata': 'Remove metadata', 'image-optimize': 'Make smaller' }[id] || id),
  });
}

test('every saved pipeline is listed with its kind, steps and naming, with Use pipeline and Delete', () => {
  const { card } = pipeCards({ recipes: [PIPE, { ...PIPE, id: 'p2', name: 'Plain', outputNameTemplate: null, operations: [{ operationId: 'image-crop', options: {} }] }], op: available('image-crop') });
  assert.match(card, /<h2>Saved pipelines<\/h2>/);
  assert.match(card, /<b>Web images<\/b><span>IMAGE · Resize → Remove metadata · \{name\}_web\.\{ext\}<\/span><\/div><span class="chip-n">Paused<\/span><button class="row-act" data-fi="usepipe" data-p="p1" aria-label="Use pipeline: Web images">Use pipeline<\/button><button class="row-act" data-fi="delpipe" data-p="p1" aria-label="Delete pipeline Web images">Delete<\/button>/);
  assert.match(card, /<b>Plain<\/b><span>IMAGE · image-crop · numbered copy · has a step this Mac cannot run<\/span>/);
  assert.match(card, /data-fi="usepipe" data-p="p2" aria-label="Use pipeline: Plain" disabled /,'a pipeline this Mac cannot run is listed and can be deleted, not used');
  assert.match(card, /<a class="link acc" data-fi="savepipe">Save paused pipeline<\/a> <span class="faint">from the steps chosen above: Make smaller<\/span>/);
  assert.equal((card.match(/class="btn/g) || []).length, 0, 'row actions and a link, no counted button');

  const selected = pipeCards({ recipes: [PIPE], R: { pipe: { ...PIPE } } });
  assert.match(selected.card, /aria-label="Selected: Web images">Selected<\/button>/);
  assert.match(selected.bar, /<b>“Web images” selected<\/b><span class="faint">IMAGE · Resize → Remove metadata · \{name\}_web\.\{ext\} · It runs locally and remains paused for automatic triggers\.<\/span><\/div><a class="link" data-fi="unpipe" style="margin-left:auto">Clear<\/a>/);
  assert.equal(pipeCards({ recipes: [PIPE] }).bar, '');
  assert.match(pipeCards({ recipes: [PIPE], R: { pipe: { ...PIPE }, running: true } }).card, /data-fi="usepipe" data-p="p1" aria-label="Selected: Web images" disabled /,'nothing is swapped under a running job');

  assert.match(pipeCards({ recipes: [] }).card, /No saved pipelines yet\./);
  assert.doesNotMatch(pipeCards({ recipes: [], watches: null }).card, /No saved pipelines yet/, 'not said before the list was read');
});

test('a pipeline\'s name, id and naming pattern are written as text, on the card and on Prepare', () => {
  const evil = '"><img src=x onerror=alert(1)>', hostile = { ...PIPE, id: evil, name: evil, outputNameTemplate: evil, media: '<b>image' };
  const { card, bar } = pipeCards({ recipes: [hostile], R: { pipe: hostile } });
  for (const html of [card, bar]) {
    assert.ok(!html.includes('<img'), 'no markup from a saved name');
    assert.ok(!html.includes('<b>image') && !html.includes('<B>IMAGE'), 'no markup from the kind');
    assert.ok(html.includes('&quot;&gt;&lt;img src=x onerror=alert(1)&gt;'));
  }
});

/* ── "Latest outcome" on Automatic ── */
const esc = s => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const latestCard = R => vm.runInNewContext(`(() => { ${line('const latestHTML=', 'latestHTML')}\nreturn latestHTML(); })()`, { R, esc });

test('Latest outcome says that nothing ran yet, then what the last job did, with its name written as text', () => {
  assert.equal(latestCard({ latest: '' }), '<div class="card mt-ac"><h2>Latest outcome</h2><p class="mt-p" data-mt="latest">No preparation run in this session yet. Results appear after you prepare files.</p></div>');
  assert.match(latestCard({ latest: '14:05 · Optimize image · 2 of 3 files · partial. Detailed results are shown in Prepare.' }), /<p class="mt-p" data-mt="latest">14:05 · Optimize image · 2 of 3 files · partial\. Detailed results are shown in Prepare\.<\/p>/);
  // The job's name is an operation label from the service or a pipeline's saved name: never markup.
  const hostile = latestCard({ latest: '14:05 · </p><img src=x onerror=alert(1)> · 1 of 1 files · ready.' });
  assert.ok(!hostile.includes('<img'), 'a name is not read as markup');
  assert.ok(hostile.includes('&lt;/p&gt;&lt;img src=x onerror=alert(1)&gt;'));
  assert.match(cut(/\n  function autoHTML\(\)\{[\s\S]*?\n  \}/, 'autoHTML'), /\$\{latestHTML\(\)\}/, 'the card is on the Automatic tab');
});
