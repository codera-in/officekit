import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';
import vm from 'node:vm';
import { mediaCodeSource } from '../scripts/build-app-ui.mjs';

// Media Toolkit behaviour 1.0.190's tests asserted on the page code of assets/officekit-media.js, which the new window
// does not run. The new page is ui/wire/media.js, one closure inside the bundle's start-up, so each function tested
// here is cut out of that file by name and run on the real rules (OfficeKitMediaCode, cut by the build) and the real
// wording (ui/data/media.js). A function that is renamed or moved fails its cut by name.
const read = path => fs.readFileSync(new URL(`../${path}`, import.meta.url), 'utf8');
const wire = read('ui/wire/media.js');
const cut = (pattern, what) => { const found = wire.match(pattern)?.[0]; assert.ok(found, `${what} is in ui/wire/media.js`); return found; };
const fn = name => cut(new RegExp(`\\n  (?:async )?function ${name}\\([^)]*\\)\\{[\\s\\S]*?\\n  \\}`), name);
const plain = x => JSON.parse(JSON.stringify(x));

const MC = vm.runInNewContext(`${mediaCodeSource(read('assets/officekit-media.js'))}\nOfficeKitMediaCode`, {});
MC.setCapabilities({ media: [{ id: 'image', operations: [{ id: 'image-convert', available: true, formats: ['jpg', 'png', 'webp', 'tif'] }, { id: 'image-optimize', available: true, formats: ['jpg'] }, { id: 'image-fit-size', available: true, formats: ['jpg', 'webp'] }] },
  { id: 'video', operations: [{ id: 'video-optimize', available: true, formats: ['m4v', 'mov'] }] }] });
const mediaWindow = {};
vm.runInNewContext(read('ui/data/media.js'), { window: mediaWindow });
const M = mediaWindow.OfficeKitMedia;

/* ── saving a prepared copy ── */
function saver({ answer, outcome = { state: 'saved' } }) {
  const R = { saves: new Map(), items: [] }, said = [], saved = [];
  let blobReads = 0;
  const response = typeof answer === 'number' ? { ok: answer >= 200 && answer < 300, status: answer, blob: async () => { blobReads += 1; return `bytes of ${answer}`; } } : null;
  const api = vm.runInNewContext(`(() => { ${fn('saveItem')}\n${fn('save')}\nreturn { saveItem, save }; })()`, {
    R, encodeURIComponent, Error,
    window: { fetch: async () => { if (answer === 'offline') throw new TypeError('Failed to fetch'); return response; } },
    OfficeKitApi: { url: path => `http://127.0.0.1:1${path}` },
    resultSave: async (blob, name) => { saved.push([blob, name]); return outcome; },
    say: (text, tone) => said.push([text, tone || '']),
  });
  return { ...api, R, said, saved, blobReads: () => blobReads };
}
const copy = { artifactId: 'a1', outputName: 'shot_prepared.png', state: 'ready' };

test('an expired copy is never read as a result file: it is marked as needing a new copy, and the page says how to get one', async () => {
  for (const status of [404, 410]) {
    const page = saver({ answer: status });
    page.R.items = [copy];
    assert.deepEqual(plain(await page.saveItem(copy)), { missing: true });
    assert.equal(page.blobReads(), 0, 'an HTTP error body must never be passed to the native save panel');
    assert.deepEqual(page.saved, []);
    assert.equal(page.R.saves.get('a1').state, 'missing');
    await page.save([copy], true);
    assert.deepEqual(page.said.at(-1), ['shot_prepared.png is no longer available. Run this file again to create a fresh copy.', 'bad']);
    await page.save([copy], false);
    assert.deepEqual(page.said.at(-1), ['0 of 1 copies saved. shot_prepared.png is no longer available.', 'bad']);
  }
});

test('a failed artifact answer is never sent to the native save panel', async () => {
  for (const answer of [500, 403, 'offline']) {
    const page = saver({ answer });
    await assert.rejects(page.saveItem(copy), error => { assert.equal(error.message, 'The result could not be saved.'); return true; });
    assert.equal(page.blobReads(), 0);
    assert.deepEqual(page.saved, []);
    assert.equal(page.R.saves.has('a1'), false, 'a copy that may still exist is not marked as gone');
    await page.save([copy], true);
    assert.deepEqual(page.said.at(-1), ['The result could not be saved.', 'bad']);
  }
});

test('a copy that is there is saved under its own name, and a cancelled save is not counted as saved', async () => {
  const page = saver({ answer: 200 });
  assert.deepEqual(plain(await page.saveItem(copy)), { state: 'saved' });
  assert.deepEqual(page.saved, [['bytes of 200', 'shot_prepared.png']]);
  assert.equal(page.R.saves.get('a1').state, 'saved');
  await page.save([copy], true);
  assert.deepEqual(page.said.at(-1), ['Saved shot_prepared.png.', 'ok']);

  const cancelled = saver({ answer: 200, outcome: { state: 'cancelled' } });
  assert.deepEqual(plain(await cancelled.saveItem(copy)), { cancelled: true });
  assert.equal(cancelled.R.saves.has('a1'), false);
  await cancelled.save([copy], true);
  assert.deepEqual(cancelled.said.at(-1), ['Save cancelled for shot_prepared.png. No copy was saved.', '']);
});

/* ── the settings fields ── */
function fields({ files, opId }) {
  const R = { files: files.map(name => ({ name })), opId };
  const fiF = Object.fromEntries(['sel', 'seg', 'sw', 'num', 'text'].map(kind => [kind, (...args) => ({ kind, args })]));
  const field = vm.runInNewContext(`(() => { ${cut(/\n  const field=\(key,value\)=>\{[\s\S]*?\n  \};/, 'field')}\nreturn field; })()`, { R, MC, M, fiF, Set });
  return (key, value) => plain(field(key, value));
}

test('JPEG is not offered as a target when every file is already a JPEG', () => {
  const jpegs = fields({ files: ['a.jpg', 'b.JPEG'], opId: 'image-convert' })('targetFormat', 'jpeg');
  assert.equal(jpegs.kind, 'sel');
  assert.equal(jpegs.args[1], 'Result format');
  assert.deepEqual(jpegs.args[2], [['png', 'PNG'], ['webp', 'WebP'], ['tiff', 'TIFF']]);
  assert.equal(jpegs.args[3], 'png', 'the choice moves to the first format that is offered');
  const mixed = fields({ files: ['a.jpg', 'b.png'], opId: 'image-convert' })('targetFormat', 'jpeg');
  assert.deepEqual(mixed.args[2].map(option => option[0]), ['jpeg', 'png', 'webp', 'tiff']);
  assert.equal(mixed.args[3], 'jpeg');
  const none = fields({ files: [], opId: 'image-convert' })('targetFormat', 'webp');
  assert.deepEqual(none.args[2].map(option => option[0]), ['jpeg', 'png', 'webp', 'tiff'], 'a link alone hides nothing');
  // M4V is called MP4 while no real MP4 is offered, and the help line says MOV is there too.
  const video = fields({ files: ['clip.mov'], opId: 'video-optimize' })('targetFormat', 'm4v');
  assert.deepEqual(video.args[2], [['m4v', 'MP4 (.m4v)'], ['mov', 'MOV']]);
  assert.equal(video.args[4], 'MOV is also offered.');
});

test('Smaller, Balanced and Higher is one segmented choice, and a target size is shown in MB', () => {
  const field = fields({ files: ['clip.mov'], opId: 'video-optimize' });
  assert.deepEqual(field('quality', 'balanced'), { kind: 'seg', args: ['o:quality', 'Quality', ['Smaller', 'Balanced', 'Higher'], 'Balanced'] });
  const image = fields({ files: ['a.png'], opId: 'image-optimize' });
  assert.equal(image('quality', 82).kind, 'num', 'a numeric quality stays a number field');
  const size = fields({ files: ['a.png'], opId: 'image-fit-size' })('targetBytes', 2000000);
  assert.deepEqual(size.args.slice(0, 3), ['o:targetBytes', 'Target size (MB)', 2]);
  assert.equal(size.args[3].min, 0);
  assert.equal(image('preserveMetadata', false).kind, 'sw');
});

/* ── a saved default opened from "Settings you saved" ── */
test('opening a saved default applies it even when a draft is remembered for that media type', () => {
  const body = cut(/usedef:\(\)=>\{ ([^\n]*) \},\n/, 'usedef').match(/usedef:\(\)=>\{ ([^\n]*) \},\n/)[1];
  const open = ({ available = true } = {}) => {
    const R = { kind: 'video', opId: 'video-optimize', options: { quality: 'higher' }, tab: 'Automations', defaults: { 'image-optimize': { quality: 70, preserveMetadata: true } },
      drafts: { image: { opId: 'image-optimize', options: { quality: 12, preserveMetadata: false } }, video: { opId: 'video-optimize', options: { quality: 'higher' } } } };
    vm.runInNewContext(`(() => { ${body} })()`, { R, el: { dataset: { o: 'image-optimize' } }, op: id => ({ id, available }), startOptions: id => plain(R.defaults[id] || MC.defaults[id] || {}) });
    return R;
  };
  const R = open();
  assert.equal(R.drafts.image, undefined, 'the remembered draft for the kind is dropped');
  assert.ok(R.drafts.video, 'other kinds keep theirs');
  assert.deepEqual([R.kind, R.opId, R.tab], ['image', 'image-optimize', 'Prepare']);
  assert.deepEqual(plain(R.options), { quality: 70, preserveMetadata: true });
  const off = open({ available: false });
  assert.deepEqual([off.kind, off.opId, off.tab], ['video', 'video-optimize', 'Automations'], 'an operation this Mac cannot run is not opened');
  assert.ok(off.drafts.image);
});

/* ── taking files ── */
function taker({ manifest, files = [], running = false }) {
  const R = { running, files: files.slice(), selections: [], items: [], finished: true, left: '' }, released = [];
  const accept = vm.runInNewContext(`(() => { ${fn('manifest')}\n${fn('accept')}\nreturn accept; })()`, {
    R, M, encodeURIComponent, Error,
    api: async () => ({ json: async () => manifest }),
    kindOfFile: f => M.kindOf(MC, f.name),
    clearSelections: () => { released.push(...R.selections.map(s => s.id)); R.selections = []; },
    followBatch: () => {},
  });
  return { accept, R, released };
}
const named = (n, ext = 'png') => Array.from({ length: n }, (_, i) => ({ id: `f${i}`, name: `shot-${i}.${ext}`, size_bytes: 10 }));

test('a batch holds at most 30 files, and nothing is added while a job runs', async () => {
  const says = async (page, options, message) => assert.rejects(page.accept({ id: 's1' }, options), error => { assert.equal(error.message, message); return true; });
  await says(taker({ manifest: { files: named(31) } }), {}, 'Select at most 30 files at a time.');
  await says(taker({ manifest: { files: named(3), hasMore: true } }), {}, 'Select at most 30 files at a time.');
  await says(taker({ manifest: { files: [] } }), {}, 'No files were selected.');
  await says(taker({ manifest: { files: named(2) }, files: named(29) }), { append: true }, 'A batch can contain up to 30 files. Clear or replace the selection before adding more.');
  await says(taker({ manifest: { files: named(1) }, running: true }), { append: true }, 'Wait for the current job to finish before adding files.');
  await says(taker({ manifest: { files: named(1, 'txt') } }), {}, 'This tool works on images, videos, audio and PDFs. That file is something else.');
  await says(taker({ manifest: { files: named(2, 'txt') } }), {}, 'This tool works on images, videos, audio and PDFs. Those files are something else.');

  const full = taker({ manifest: { files: named(1) }, files: named(29) });
  assert.equal(await full.accept({ id: 's2' }, { append: true }), 1);
  assert.equal(full.R.files.length, 30);
  assert.equal(full.R.files.at(-1).selectionId, 's2');
  assert.equal(full.R.finished, false);

  const replaced = taker({ manifest: { files: [...named(2), { id: 'x', name: 'notes.txt', size_bytes: 1 }] }, files: named(5) });
  replaced.R.selections = [{ id: 'old', owned: true }];
  assert.equal(await replaced.accept({ id: 's3' }), 2);
  assert.deepEqual(replaced.released, ['old'], 'the selection it replaces is given back');
  assert.equal(replaced.R.files.length, 2);
  assert.equal(replaced.R.left, ' 1 left out: not an image, video, audio file or PDF.');
});

/* ── ⌃⇧C: the picture on the clipboard ── */
function clipboard({ pipeline = null, job, artifact = { size: 1234567 }, failSubmit = false }) {
  const sent = [], written = [], deleted = [];
  const answer = body => ({ json: async () => body, blob: async () => artifact });
  const prepare = vm.runInNewContext(`(() => { ${fn('prepareClipboardImage')}\nreturn prepareClipboardImage; })()`, {
    Error, Promise, FormData, encodeURIComponent,
    setTimeout: resolve => resolve(),
    clipboardPipeline: async () => pipeline,
    json: (path, body) => ({ method: 'POST', body: JSON.stringify(body) }),
    api: async (path, init, fallback) => {
      if (path === '/api/media-image-stagings') return answer({ stagingId: 'st-1' });
      if (path === '/api/media-jobs') { if (failSubmit) throw Error(fallback); sent.push(JSON.parse(init.body)); return answer({ id: 'job-1' }); }
      if (path === '/api/media-jobs/job-1') return answer(job);
      if (path.startsWith('/api/media-artifacts/')) return answer(null);
      throw Error(`unexpected ${path}`);
    },
    NB: { clipboardImage: { write: async blob => { written.push(blob); } } },
    window: { fetch: async (url, init) => { deleted.push([url, init.method]); return { ok: true }; } },
    OfficeKitApi: { url: path => path },
  });
  return { prepare, sent, written, deleted };
}
const picture = new File(['png'], 'clipboard-image.png', { type: 'image/png' });
const ready = { state: 'ready', items: [{ state: 'ready', artifactId: 'a1', outputName: 'clipboard_prepared.png' }] };

test('⌃⇧C prepares the clipboard picture without its hidden details, or with the pinned recipe, and only a finished copy reaches the clipboard', async () => {
  const plainRun = clipboard({ job: ready });
  assert.deepEqual(plain(await plainRun.prepare(picture)), { outputBytes: 1234567, outputName: 'clipboard_prepared.png' });
  assert.deepEqual(plainRun.sent, [{ items: [{ source: { kind: 'staged-image', stagingId: 'st-1' }, operations: [{ operationId: 'image-optimize', options: { quality: 82, preserveMetadata: false } }] }] }]);
  assert.equal(plainRun.written.length, 1);

  const recipe = { operations: [{ operationId: 'image-convert', options: { targetFormat: 'webp' } }], outputNameTemplate: '{name}-web' };
  const pinned = clipboard({ pipeline: recipe, job: ready });
  await pinned.prepare(picture);
  assert.deepEqual(pinned.sent[0].items[0].operations, recipe.operations);
  assert.equal(pinned.sent[0].items[0].outputNameTemplate, '{name}-web');

  for (const job of [{ state: 'failed', items: [{ state: 'failed', errorCode: 'input_limit' }] }, { state: 'ready', items: [{ state: 'ready' }] }, { state: 'cancelled', items: [] }]) {
    const failed = clipboard({ job });
    await assert.rejects(failed.prepare(picture), error => { assert.equal(error.message, job.items[0]?.errorCode || 'Clipboard image could not be prepared.'); return true; });
    assert.deepEqual(failed.written, [], 'the clipboard keeps what it had');
  }
  // A job that never started gives its one-use staged picture back.
  const refused = clipboard({ job: ready, failSubmit: true });
  await assert.rejects(refused.prepare(picture), /Clipboard image preparation could not start\./);
  assert.deepEqual(refused.deleted, [['/api/media-image-stagings/st-1', 'DELETE']]);
  assert.deepEqual(refused.written, []);
});

test('the ⌃⇧C message uses the shared readable size, and says plainly when there is no picture', async () => {
  const press = async ({ file = { name: 'x.png' }, result, error }) => {
    const toasts = [];
    const page = vm.runInNewContext(`(() => { let hotkeyBusy=false; ${fn('runClipboardHotkey')}\nreturn { run: runClipboardHotkey }; })()`, {
      M, NB: { clipboardImage: { read: async () => file } }, toast: text => toasts.push(text),
      prepareClipboardImage: async () => { if (error) throw error; return result; },
    });
    const first = page.run(), second = page.run();
    await Promise.all([first, second]);
    return toasts;
  };
  assert.deepEqual(await press({ result: { outputBytes: 1234567, outputName: 'shot_prepared.png' } }),
    ['Clipboard preparation is already in progress.', 'Prepared shot_prepared.png · 1.2 MB. The prepared image is on the clipboard; the source file is unchanged.']);
  assert.equal((await press({ result: { outputBytes: 900 } })).at(-1), 'Prepared clipboard image · 900 bytes. The prepared image is on the clipboard; the source file is unchanged.');
  assert.equal((await press({ file: null })).at(-1), 'The clipboard does not contain a readable image; no content was changed.');
  assert.equal((await press({ error: Object.assign(Error('denied'), { name: 'NotAllowedError' }) })).at(-1), 'The clipboard does not contain a readable image; no content was changed.');
  assert.equal((await press({ error: Error('The pinned media pipeline is unavailable or has unsupported steps.') })).at(-1), 'The pinned media pipeline is unavailable or has unsupported steps.');
  assert.equal((await press({ error: {} })).at(-1), 'Clipboard image preparation failed.');
});

/* ── the words on the page ── */
test('the drop zone and the link help say what OfficeKit can and cannot do, and choosing files is in the drop zone', () => {
  const drop = cut(/const drop=`<div class="drop fi-tall" data-drop>[^\n]*`;/, 'the drop zone');
  assert.match(drop, /<b>Drop images, videos, PDFs or audio<\/b><span>Up to 30 files\. Types can be mixed\. Originals are never changed\.<\/span>/);
  assert.match(drop, /<button class="btn" data-fi="choose">\$\{ico\('plus'\)\}Choose files…<\/button>/);
  // The bottom bar holds the action on the chosen files (prepare, cancel, download, retry), never the choosing.
  const bar = cut(/\n    const bar=\(\)=>\{[\s\S]*?\n    R\.draw=draw;/, 'the bar');
  assert.doesNotMatch(bar, /choose\(|data-fi="(choose|add)"|Choose files…|Select files|Add files/);
  assert.match(bar, /'Choose files to begin'/, 'with nothing chosen the bar only says so');
  assert.match(wire, /Public HTTPS only; YouTube and X pages, sign-in links and private network addresses are refused\./);
  assert.match(wire, /data-fi="check">\$\{R\.checking\?'Checking public link…':'Check link'\}<\/a>/);
  // A link alone has no file, so the button takes its kind from the link.
  assert.equal(M.runLabel(MC, 1, ['video'], 'video-optimize'), 'Make 1 video smaller');
  assert.doesNotMatch(M.runLabel(MC, 1, ['video'], 'video-optimize'), /\/|·/);
});
