// The Images pages of the new UI (ui/wire/images.js, ui/specs/specs-img.js), for the 1.0.190 behaviours no other live
// test asserts: where each old image tool name opens, and what Compare images shows for a mismatch, a change, no
// change and a failure. The Compare page is cut out of ui/wire/images.js and run here on a stand-in page with the real
// 1.0.190 model (assets/officekit-slice-image.js). Parked suite: legacy/tests/image-tools-ui.mjs.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';
import vm from 'node:vm';
import { loadToolCatalog } from '../scripts/tool-catalog.mjs';

const read = file => fs.readFileSync(new URL(`../${file}`, import.meta.url), 'utf8');
const wire = read('ui/wire/images.js');
const between = (source, from, to) => {
  const a = source.indexOf(from), b = source.indexOf(to, a);
  assert.ok(a >= 0 && b > a, `${from.trim().slice(0, 40)} … ${to.trim().slice(0, 40)} is in the source`);
  return source.slice(a, b);
};
const plain = value => JSON.parse(JSON.stringify(value));

const imagesWindow = {};
vm.runInNewContext(read('ui/data/images.js'), { window: imagesWindow, Object, Number, String, Array, Date, JSON, RegExp });
const IM = imagesWindow.OfficeKitImages;
const sliceWindow = { OfficeKitExtensions: { register() {} }, addEventListener() {} };
vm.runInNewContext(read('assets/officekit-slice-image.js'), { window: sliceWindow, FormData, Blob, atob, URL });
const T = sliceWindow.OfficeKitImageTools;

// 1.0.190 (UI item 20): eighteen image entries became four tools; each old name opened the view that replaced it.
const OPENS = {
  image_rotate_flip: ['img-batch', 'rotate'], image_dpi: ['img-batch', 'dpi'], image_grayscale: ['img-batch', 'grayscale'], image_adjust: ['img-batch', 'adjust'],
  image_border: ['img-batch', 'border'], image_exif_view: ['img-photo'], image_palette: ['img-photo'], image_data_uri: ['img-datauri'], image_icon_pack: ['img-icons'],
  image_collage: ['img-collage'], image_contact_sheet: ['img-collage'], image_collage_sheet: ['img-collage'], image_compare: ['img-compare'], image_text: ['img-text'],
};

test('every image catalogue entry opens the page that replaced its 1.0.190 view', () => {
  const specs = {};
  vm.runInNewContext(read('ui/specs/specs-img.js'), { SPECS: specs, SPEC: spec => { specs[spec.id] = spec; } });
  const catalogue = loadToolCatalog().tools.filter(tool => tool.tab === 'image-tools').map(tool => tool.id).sort();
  assert.deepEqual(catalogue, Object.keys(OPENS).sort());
  for (const [id, [page, step]] of Object.entries(OPENS)) {
    assert.equal(specs[id]?.custom, page, id);
    assert.equal(IM.ENTRY[id], step, `${id} opens on its one step`);
    assert.equal(typeof between(wire, `BESPOKE['${page}']=`, '\n'), 'string', `${page} is a page of ui/wire/images.js`);
  }
  // The photo card shows colours for Dominant Colors, and the contact sheet opens on Pages (PDF).
  assert.match(wire, /colors=spec\.id==='image_palette'/);
  assert.match(wire, /mode:spec\.id==='image_contact_sheet'\?'pages':'image'/);
});

// 1.0.190's resize client showed the engine's own refusal (the batch pixel-work limit) as the error. The batch is a
// file job now; the page adds "Nothing was saved." to whatever this throws.
test('a file job that fails is reported with the engine\'s own reason, and a cancelled one is told apart', async () => {
  const run = answers => {
    const calls = [];
    const api = async (path, init) => { calls.push([path, init?.method || 'GET']); return { json: async () => (path === '/api/file-jobs' ? { id: 'j1' } : answers.shift()) }; };
    const runJob = vm.runInNewContext(`${between(wire, '  async function runJob(', '  const cancelJob=')}\nrunJob`, { api, sleep: async () => {}, Error, JSON });
    const jobs = new Set();
    return { calls, jobs, done: runJob('image-batch', ['s1'], { steps: [{ type: 'resize', max_edge: 1600 }] }, { jobs }) };
  };
  const reason = 'The image batch requires too much processing; select fewer or smaller images.';
  const refused = run([{ state: 'running' }, { state: 'failed', error: reason }]);
  await assert.rejects(refused.done, error => error.message === reason && !error.cancelled);
  assert.equal(refused.jobs.size, 0, 'a finished job is no longer cancellable');
  await assert.rejects(run([{ state: 'failed' }]).done, error => error.message === 'The photos could not be processed.');
  await assert.rejects(run([{ state: 'cancelled' }]).done, error => error.cancelled === true);
  const ready = run([{ state: 'queued' }, { state: 'ready' }, { count: 2 }]);
  assert.deepEqual(plain(await ready.done), { id: 'j1', report: { count: 2 } });
  assert.deepEqual(ready.calls.map(call => call.join(' ')), ['/api/file-jobs POST', '/api/file-jobs/j1 GET', '/api/file-jobs/j1 GET', '/api/file-jobs/j1/results?format=json GET']);
});

// ── Compare images ──
const COMPARE = between(wire, "  const CMODE={side:'Side by side'", '  /* ── Image to text');
const protoLine = start => { const line = read('ui/proto/parity-fix-img.js').split('\n').find(text => text.startsWith(start)); assert.ok(line, start); return line; };
const flush = () => new Promise(resolve => setImmediate(resolve));
const picture = name => Object.assign(new Blob(['x'], { type: 'image/png' }), { name });

function comparePage(answer) {
  const seen = { html: '', bar: null, posts: [], saved: [], handlers: null };
  const spec = { id: 'image_compare', custom: 'img-compare' }, state = {};
  const context = {
    T, IM, BESPOKE: {}, DROPS: {}, spec, tstate: () => state, here: () => true, esc: text => String(text).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;'),
    ico: () => '', hydrate() {}, barLinks() {}, forget() {}, urlOf: file => `blob:${file.name}`, thumb: () => '', okExt: (file, list) => list.includes(`.${file.name.split('.').pop()}`),
    EXT: T.SUPPORTED_EXTENSIONS, fiShell: (s, t, inner) => inner, setHtml: (view, html) => { seen.html = html; }, $: () => null, askPaid: () => true, pickFiles: async () => [],
    paidOr: (t, name, fn) => fn, base: file => file.name.replace(/\.[^.]+$/, ''), savedLine: saved => `Saved ${saved.name}.`,
    saveBlob: async (blob, name) => { seen.saved.push(name); return { state: 'saved', name }; },
    ownBar: (status, buttons, tone) => { seen.bar = { status, buttons, tone }; },
    fiWire: (view, s, handlers) => { seen.handlers = handlers; },
    postForm: async (path, body) => { seen.posts.push({ path, alignment: body.get('alignment'), threshold: body.get('threshold') }); const next = answer(seen.posts.length); if (next instanceof Error) throw next; return { json: async () => next }; },
    setTimeout: fn => { fn(); return 1; }, clearTimeout() {}, Error, Object, Number, Math,
  };
  vm.runInNewContext(`${protoLine('const fiErr=')}\n${protoLine('const fiPct=')}\n${COMPARE}`, context);
  context.BESPOKE['img-compare'](spec, {}, { n: 'Compare images' });
  const choose = async () => { context.DROPS['img-compare'](spec, [picture('a.png'), picture('b.png')]); await flush(); await flush(); };
  const set = async (key, value) => { seen.handlers.set(key, value); seen.handlers.draw(); await flush(); await flush(); };
  // AGENTS.md "Button Limit": the bar's buttons and the page's own; tabs and in-text links are not counted.
  const buttons = () => seen.bar.buttons.length + (seen.html.match(/<button class="btn"/g) || []).length;
  return { seen, state, context, spec, choose, set, buttons, save: () => seen.bar.buttons[0] };
}

const CHANGED = { comparable: true, changed_pixels: 12288, changed_ratio: 0.004096, threshold: 8, max_channel_delta: 214, a: { w: 2000, h: 1500 }, b: { w: 2000, h: 1500 }, difference_png: 'data:image/png;base64,AAAA' };
const MISMATCH = { comparable: false, reason: 'size_mismatch', threshold: 8, a: { w: 2000, h: 1500 }, b: { w: 1000, h: 750 } };

test('before two images are chosen nothing is compared and Save is off', () => {
  const page = comparePage(() => CHANGED);
  assert.match(page.seen.html, /Choose two images to compare them on this device\./);
  assert.equal(page.seen.posts.length, 0);
  assert.equal(page.save().dis, true);
  assert.equal(page.buttons(), 3, 'two Choose image… and Save');
});

test('a picker is shown only for a missing image, and a file name is written as text', async () => {
  const page = comparePage(() => CHANGED);
  assert.equal((page.seen.html.match(/>Choose image…</g) || []).length, 2);
  page.context.DROPS['img-compare'](page.spec, [picture('<img src=x onerror="alert(1)">.png')]);
  page.context.DROPS['img-compare'](page.spec, [picture('b.png')]);
  await flush(); await flush();
  assert.doesNotMatch(page.seen.html, /Choose image…/);
  assert.match(page.seen.html, /<b>First · &lt;img src=x onerror=&quot;alert\(1\)&quot;&gt;\.png<\/b>/);
  assert.doesNotMatch(page.seen.html, /<img src=x/);
  assert.match(page.seen.html, /aria-label="Change the first image">Change</);
  assert.match(page.seen.html, /aria-label="Change the second image">Change</);
  assert.equal(page.seen.posts.length, 1, 'compared once both are chosen');
  assert.equal(page.buttons(), 1);
});

test('a size mismatch waits for a choice with Save off, in every mode, and shows no threshold', async () => {
  const page = comparePage(() => MISMATCH);
  await page.choose();
  for (const mode of ['side', 'overlay', 'diff']) {
    await page.set('mode', mode);
    assert.match(page.seen.html, /<b>The images are different sizes\.<\/b> The first is 2000 × 1500 and the second is 1000 × 750\./);
    assert.doesNotMatch(page.seen.html, /data-fk="th"/, mode);
    assert.equal(page.seen.bar.status, 'Waiting for a choice.');
    assert.equal(page.save().dis, true, mode);
    assert.ok(page.buttons() <= 3, mode);
  }
});

test('a changed Difference result shows the three counts, and the threshold only in Difference', async () => {
  const page = comparePage(() => CHANGED);
  await page.choose();
  assert.deepEqual(plain(page.seen.posts[0]), { path: '/api/image-comparisons', alignment: 'none', threshold: '8' });
  assert.doesNotMatch(page.seen.html, /data-fk="th"/, 'Side by side has no threshold');
  await page.set('mode', 'overlay');
  assert.match(page.seen.html, /data-fk="op"/);
  assert.ok(page.buttons() <= 3);
  assert.doesNotMatch(page.seen.html, /data-fk="th"/, 'Overlay has no threshold');
  await page.set('mode', 'diff');
  assert.equal(page.seen.html.split('data-fk="th"').length - 1, 1, 'one threshold slider');
  assert.ok(page.buttons() <= 3);
  const stats = between(page.seen.html, '<div class="stats"', '</div></div>');
  assert.equal((stats.match(/<b>/g) || []).length, 3, 'three counts');
  assert.match(stats, /<span>of the picture changed<\/span><b>0\.41%<\/b>/);
  assert.match(stats, /<span>dots changed, of 3,000,000<\/span><b>12,288<\/b>/);
  assert.match(stats, /<span>biggest color change<\/span><b>84%<\/b>/);
  assert.doesNotMatch(page.seen.html, /No change found/);
  assert.match(page.seen.html, /alt="Difference map"/);
  assert.equal(page.save().dis, false);
  await page.save().fn();
  assert.deepEqual(page.seen.saved, ['a-vs-b-difference.png']);
});

test('no change is said plainly, with no counts, and never as "identical"', async () => {
  const page = comparePage(() => ({ ...CHANGED, changed_pixels: 0, changed_ratio: 0, max_channel_delta: 0 }));
  await page.choose();
  await page.set('mode', 'diff');
  assert.match(page.seen.html, /No change found with this setting\. Both pictures are 2000 × 1500\./);
  assert.doesNotMatch(page.seen.html, /class="stats"/);
  assert.match(page.seen.html, /It can’t say whether they look the same to a person\./);
  assert.doesNotMatch(COMPARE, /identical/i, 'no wording of the page claims the images are identical');
});

test('a mismatch that arrives after a comparable result replaces it, and its threshold goes', async () => {
  let next = CHANGED;
  const page = comparePage(() => next);
  await page.choose();
  await page.set('mode', 'diff');
  assert.match(page.seen.html, /data-fk="th"/);
  next = MISMATCH;
  await page.set('th', '60');
  assert.equal(page.seen.posts.at(-1).threshold, '60');
  assert.doesNotMatch(page.seen.html, /data-fk="th"|class="stats"|Difference map/);
  assert.equal(page.save().dis, true);
});

test('a failed comparison clears the last result, says why as an alert and keeps Save off', async () => {
  let next = CHANGED;
  const page = comparePage(() => next);
  await page.choose();
  await page.set('mode', 'diff');
  assert.match(page.seen.html, /Difference map/);
  next = Error('');
  await page.set('th', '20');
  assert.equal(page.state.rk.res, null);
  assert.doesNotMatch(page.seen.html, /Difference map|class="stats"/, 'the stale result is gone');
  assert.match(page.seen.html, /<div class="errline" role="alert"><span>Images could not be compared\. Check the files and try again\.<\/span><\/div>/);
  assert.equal(page.save().dis, true);
  next = Error('The images exceed the supported 64 MB input limit.');
  await page.set('th', '30');
  assert.match(page.seen.html, /role="alert"><span>The images exceed the supported 64 MB input limit\./);
});
