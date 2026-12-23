import { goTool } from './go-tool.mjs';
import { expect, test } from '@playwright/test';
import { buttonCount, openApp, rec, serveCatalogue } from './catalogue-real.mjs';

// The Media Toolkit on a stubbed API (plan 2026-12-20-redesign-phase-d4-images-media, Task D4-5): the page opens empty,
// files come from the native picker, a window drop (NB.media) or the tool choice, the operations and their settings
// are this Mac's (/api/media-capabilities), and a job's per-file results are saved one by one from /api/media-artifacts.
const TOOLS = [rec('media_toolkit', 'Media Toolkit', 'Video & audio'), rec('qr_generator', 'QR code', 'Images')];
const CAPS = { version: 1, maxInputBytes: 67108864, maxBatchItems: 30, media: [
  { id: 'image', label: 'Images', operations: [
    { id: 'image-optimize', label: 'Optimize image', available: true, formats: ['jpg', 'jpeg', 'png', 'webp'] },
    { id: 'image-convert', label: 'Convert image', available: true, formats: ['jpg', 'png', 'webp', 'tif'] },
    { id: 'image-crop', label: 'Crop image', available: false, formats: ['png'], reason: 'Cropping isn’t available in this build.' },
    { id: 'image-watermark', label: 'Add text watermark', available: true, formats: ['png'] },
    { id: 'image-watermark-overlay', label: 'Add image watermark', available: true, formats: ['png'] }] },
  { id: 'video', label: 'Video', operations: [{ id: 'video-mute', label: 'Remove video audio', task: 'Remove the sound from a video', summary: 'Save a silent copy.', inputs: ['mov', 'mp4'], available: true, formats: ['mov'] }, { id: 'video-optimize', label: 'Optimize / convert video', task: 'Make a video smaller', summary: 'Fewer MB.', inputs: ['mov', 'mp4'], available: true, formats: ['m4v', 'mov'] }] },
  { id: 'audio', label: 'Audio', operations: [{ id: 'audio-normalize', label: 'Normalize loudness', available: true, formats: ['m4a'] }] },
  { id: 'pdf', label: 'PDF', operations: [{ id: 'pdf-lossless-compress', label: 'Lossless PDF compression', available: false, formats: ['pdf'], reason: 'No local adapter is available.' }] },
] };
const file = (id, name, size) => ({ id, name, size_bytes: size });
const FILES = [file('f1', 'shot.png', 2097152), file('f2', 'clip.mov', 8388608), file('f3', 'memo.m4a', 1048576)];

async function start(page, { lic = 'active', caps = CAPS, files = FILES, job = null, artifacts = {}, intake = null } = {}) {
  await page.addInitScript(([lic, intake]) => {
    Object.assign(window, { __lic: lic, __calls: [], __listeners: {}, __intake: intake ? [intake] : [] });
    const exempt = new Set(['license_state', 'license_status', 'result_copy_text', 'result_save', 'result_reveal']);
    window.__TAURI__ = {
      core: { invoke: async (cmd, args) => {
        window.__calls.push({ command: cmd, args: args === undefined ? null : JSON.parse(JSON.stringify(args)) });
        if (cmd === 'license_state') return window.__lic;
        if (cmd === 'license_status') return { device_slots_used: 1, device_slots_allowed: 3 };
        if (!exempt.has(cmd) && window.__lic !== 'active') throw 'license_required';
        if (cmd === 'result_save') return { state: 'saved', name: args.suggestedName };
        if (cmd === 'file_selection_open') return { id: 'sel1', displayNames: [], access: 'read' };
        if (cmd === 'file_intake_pending') { const q = window.__intake; window.__intake = []; return q; }
        return null;
      } },
      event: { listen: async (name, fn) => { window.__listeners[name] = fn; return () => {}; }, emit: async () => {} },
    };
  }, [lic, intake]);
  await serveCatalogue(page, { tools: TOOLS });
  const posts = [];
  await page.route('**/api/media-capabilities', route => (caps === 'down' ? route.fulfill({ status: 503, json: { detail: 'off' } }) : route.fulfill({ json: caps })));
  await page.route('**/api/media-operation-defaults**', route => {
    const req = route.request();
    if (req.method() === 'PUT') { posts.push({ path: new URL(req.url()).pathname, body: JSON.parse(req.postData()) }); return route.fulfill({ json: JSON.parse(req.postData()) }); }
    return route.fulfill({ json: { 'image-optimize': { quality: 70, preserveMetadata: false }, 'image-resize': { maxWidth: 'x' } } });
  });
  await page.route('**/api/file-selections/**', route => {
    const req = route.request(), url = new URL(req.url());
    if (req.method() === 'DELETE') { posts.push({ path: url.pathname, method: 'DELETE' }); return route.fulfill({ status: 204 }); }
    if (url.pathname.endsWith('/subsets')) { posts.push({ path: url.pathname, body: JSON.parse(req.postData()) }); return route.fulfill({ status: 201, json: { id: 'sub1' } }); }
    const id = url.pathname.split('/')[3];
    const list = id === 'drop1' ? [file('d1', 'extra.jpg', 4096)] : id === 'sub1' ? files.filter(f => f.id !== 'f3') : files;
    return route.fulfill({ json: { id, files: list, offset: 0, hasMore: false } });
  });
  await page.route('**/api/media-previews/**', route => route.fulfill({ json: { kind: 'image', width: 1, height: 1, contentType: 'image/png', dataBase64: 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==' } }));
  let polls = 0;
  await page.route('**/api/media-jobs**', route => {
    const req = route.request(), url = new URL(req.url());
    if (req.method() === 'POST' && url.pathname === '/api/media-jobs') { posts.push({ path: '/api/media-jobs', body: JSON.parse(req.postData()) }); polls = 0; return route.fulfill({ status: 202, json: { id: 'job1' } }); }
    if (url.pathname.endsWith('/cancellations')) { posts.push({ path: url.pathname }); return route.fulfill({ status: 202, json: {} }); }
    polls += 1;
    const body = posts.filter(p => p.path === '/api/media-jobs').at(-1).body;
    return route.fulfill({ json: typeof job === 'function' ? job(body, polls) : job });
  });
  await page.route('**/api/media-artifacts/**', route => {
    const id = new URL(route.request().url()).pathname.split('/').at(-1), a = artifacts[id];
    return a === 410 ? route.fulfill({ status: 410, json: { detail: 'gone' } }) : route.fulfill({ status: 200, headers: { 'content-type': 'application/octet-stream' }, body: a || 'bytes' });
  });
  const problems = await openApp(page);
  return { posts, problems };
}
const open = async (page, id = 'media_toolkit') => {
  await goTool(page, id);
  await expect(page.locator('#v-tool')).toBeVisible();
};
const calls = (page, cmd) => page.evaluate(c => window.__calls.filter(x => x.command === c).map(x => x.args), cmd);
const item = (fileId, name, extra) => ({ fileId, name, state: 'ready', artifactId: `a-${fileId}`, outputName: name.replace(/\.(\w+)$/, '_prepared.$1'), inputBytes: 2097152, outputBytes: 1048576, ...extra });
const done = (body, items, state = 'ready') => ({ id: 'job1', state, phase: 'Done', progress: body.items.length, total: body.items.length, items });

test('the page opens empty, a mixed batch gets one task per kind, and the job, results and saves are 1.0.190’s', async ({ page }) => {
  const job = (body, n) => n < 2 ? { id: 'job1', state: 'running', phase: 'Preparing', progress: 1, total: 3, items: [] }
    : done(body, [item('f1', 'shot.png'), item('f2', 'clip.mov', { outputBytes: 4194304, inputBytes: 8388608 }), { fileId: 'f3', name: 'memo.m4a', state: 'failed', errorCode: 'input_limit' }], 'partial');
  const { posts, problems } = await start(page, { job });
  await open(page);
  await expect(page.locator('#v-tool .mt-strip')).toHaveCount(0);
  await expect(page.locator('#v-tool .drop [data-fi="choose"]')).toBeVisible();
  await expect(page.locator('#b-act')).toBeDisabled();
  await expect(page.locator('#status')).toHaveText('Choose files to begin');
  await page.locator('#v-tool [data-fi="choose"]').click();
  await expect(page.locator('#v-tool .mt-sum')).toHaveText('3 files · 11.0 MB');
  await expect(page.locator('#v-tool .ttabs[role="tablist"] [data-fi="kind"]')).toHaveText(['Images · 1 · Make smaller', 'Video · 1 · Remove audio', 'Audio · 1 · Normalize loudness']);
  // Only this Mac's operations: what it can't do is one line with the reason on hover, tiles the service doesn't list are absent.
  await expect(page.locator('#v-tool .mt-tile b')).toHaveText(['Make smaller', 'Convert', 'Watermark']);
  await expect(page.locator('#v-tool .mt-off')).toHaveText('Not in this version yet: Crop.');
  await expect(page.locator('#v-tool .mt-looks img')).toHaveCount(1); // the picture itself, from the service
  // The saved local default (70) is used; an invalid saved default is ignored.
  await expect(page.locator('#v-tool [data-fk="o:quality"]')).toHaveValue('70');
  await page.locator('#v-tool [data-fk="o:quality"]').fill('85');
  await page.locator('#v-tool [data-fi="kind"][data-k="video"]').click();
  await page.locator('#v-tool .mt-tile[data-t="video-optimize"]').click();
  await page.locator('#v-tool [data-fk="o:quality"][data-v="Higher"]').click();
  await expect(page.locator('#b-act')).toHaveText(/Prepare 3 files/);
  expect(await buttonCount(page)).toBeLessThanOrEqual(3);
  await page.locator('#b-act').click();
  await expect(page.locator('#status')).toHaveText('✓ 2 of 3 files ready · 1 failed', { timeout: 10_000 });
  const body = posts.find(p => p.path === '/api/media-jobs').body;
  expect(body).toEqual({ items: [
    { source: { kind: 'selection', selectionId: 'sel1', fileId: 'f1' }, operations: [{ operationId: 'image-optimize', options: { quality: 85, preserveMetadata: false } }] },
    { source: { kind: 'selection', selectionId: 'sel1', fileId: 'f2' }, operations: [{ operationId: 'video-optimize', options: { targetFormat: 'm4v', quality: 'higher' } }] },
    { source: { kind: 'selection', selectionId: 'sel1', fileId: 'f3' }, operations: [{ operationId: 'audio-normalize', options: { targetLufs: -14 } }] }] });
  await expect(page.locator('#v-tool .mt-done h2')).toHaveText('2 of 3 files ready');
  await expect(page.locator('#v-tool .mt-done')).toContainText('10.0 MB → 5.0 MB, 50% smaller.');
  await expect(page.locator('#v-tool .mt-done')).toContainText('Too large to process here.');
  await expect(page.locator('#v-tool .mt-done')).toContainText('2.0 MB → 1.0 MB · 50% smaller');
  await expect(page.locator('#b-act')).toHaveText(/Download 2 files/);
  await page.locator('#b-act').click();
  await expect(page.locator('#status')).toContainText('Saved clip_prepared.mov.');
  expect((await calls(page, 'result_save')).map(x => x.suggestedName)).toEqual(['shot_prepared.png', 'clip_prepared.mov']);
  await page.locator('#status [data-fi="reveal"]').click();
  expect(await calls(page, 'result_reveal')).toHaveLength(1);
  await expect(page.locator('#v-tool .mt-done .chip-ok')).toHaveCount(2);
  await expect(page.locator('#b-act')).toBeHidden();
  // Try this file again sends only that file, and keeps the other results.
  await page.locator('#v-tool [data-fi="retry"]').click();
  await expect.poll(() => posts.filter(p => p.path === '/api/media-jobs').length).toBe(2);
  expect(posts.filter(p => p.path === '/api/media-jobs')[1].body.items.map(x => x.source.fileId)).toEqual(['f3']);
  expect(problems).toEqual([]);
});

test('one kind names the action, a bad setting blocks it, and Cancel asks the service to stop', async ({ page }) => {
  const job = () => ({ id: 'job1', state: 'running', phase: 'Reading', progress: 0, total: 1, items: [] });
  const { posts } = await start(page, { files: [file('f1', 'a.png', 10), file('f2', 'b.jpg', 20)], job });
  await open(page);
  await page.locator('#v-tool [data-fi="choose"]').click();
  await expect(page.locator('#v-tool .ttabs [data-fi="kind"]')).toHaveCount(0);
  await expect(page.locator('#b-act')).toHaveText(/Make 2 images smaller/);
  await page.locator('#v-tool [data-fk="o:quality"]').fill('0');
  await expect(page.locator('#b-act')).toBeDisabled();
  await expect(page.locator('#status')).toHaveText('Correct the highlighted operation settings before preparing files.');
  await page.locator('#v-tool [data-fk="o:quality"]').fill('60');
  await page.locator('#v-tool .mt-tile[data-t="image-convert"]').click();
  await expect(page.locator('#b-act')).toHaveText(/Convert 2 images/);
  await expect(page.locator('#v-tool select[data-fk="o:targetFormat"] option')).toHaveText(['JPEG', 'PNG', 'WebP', 'TIFF']);
  // Watermark: Text or Logo, and a logo watermark needs a logo first.
  await page.locator('#v-tool .mt-tile[data-t="image-watermark"]').click();
  await page.locator('#v-tool [data-fk="variant"][data-v="Logo"]').click();
  await expect(page.locator('#v-tool')).toContainText('No logo selected. Choose one before preparing a watermark copy.');
  await page.locator('#b-act').click();
  await expect(page.locator('#status')).toHaveText('Choose a logo before preparing watermark copies.');
  await page.locator('#v-tool [data-fk="variant"][data-v="Text"]').click();
  // The file list: untick one, and the action follows.
  await page.locator('#v-tool [data-fi="panel"]').first().click();
  await page.locator('#v-tool [data-fi="tog"][data-ix="1"]').click();
  await expect(page.locator('#v-tool .mt-sum')).toContainText('1 left out');
  await expect(page.locator('#b-act')).toHaveText(/Watermark 1 image/);
  await page.locator('#b-act').click();
  await expect(page.locator('#b-act')).toHaveText(/Cancel/);
  expect(await buttonCount(page)).toBeLessThanOrEqual(3);
  await page.locator('#b-act').click();
  await expect.poll(() => posts.some(p => p.path === '/api/media-jobs/job1/cancellations')).toBe(true);
  await expect(page.locator('#b-act')).toHaveText('Stopping…');
  await expect(page.locator('#b-act')).toBeDisabled();
  expect(posts.find(p => p.path === '/api/media-jobs').body.items).toHaveLength(1);
});

test('the tool choice lists only this Mac’s media operations and opens the toolkit on the one picked, with its files', async ({ page }) => {
  const sel = { id: 'sel1', intakeSource: 'drop' };
  const { posts } = await start(page, { intake: sel, files: [file('f1', 'clip.mov', 100), file('f3', 'memo.m4a', 50)] });
  await expect(page.locator('#v-intake')).toBeVisible();
  await expect(page.locator('#v-intake')).not.toContainText('Audio / Video operations');
  await expect(page.locator('#v-intake [data-ok-pick="media_toolkit"]')).toHaveCount(0);
  await page.locator('#v-intake [data-ok-ifile="1"]').uncheck();
  await expect(page.locator('#v-intake [data-ok-pick="media_toolkit"] b')).toHaveText(['Remove the sound from a video', 'Make a video smaller']);
  if (!await page.locator('#v-intake [aria-label="Video"]').isVisible()) await page.locator('#v-intake .nl-more summary').click();
  await expect(page.locator('#v-intake [aria-label="Video"]')).toBeVisible();
  await page.locator('#v-intake [data-ok-op="video-mute"]').click();
  await expect(page.locator('#v-tool .mt-tile[aria-pressed="true"] b')).toHaveText('Remove audio');
  await expect(page.locator('#b-act')).toHaveText(/Mute 1 video/);
  expect(posts.find(p => p.path.endsWith('/subsets')).body).toEqual({ fileIds: ['f1'] });
});

test('a media operation chosen in the launcher opens straight on it, although the list of operations is still being read', async ({ page }) => {
  await start(page, { intake: { id: 'sel1', intakeSource: 'launcher', intakeTool: 'media_toolkit:video-mute' }, files: [file('f1', 'clip.mp4', 100)] });
  await expect(page.locator('#v-tool .mt-tile[aria-pressed="true"] b')).toHaveText('Remove audio');
  await expect(page.locator('#b-act')).toHaveText(/Mute 1 video/);
});

test('a file it cannot work on is left out and said, never a reason to refuse the rest', async ({ page }) => {
  await start(page, { files: [file('f1', 'a.png', 10), file('f2', 'notes.txt', 10)] });
  await open(page);
  await page.locator('#v-tool [data-fi="choose"]').click();
  await expect(page.locator('#v-tool .mt-sum')).toHaveText('1 file · 10 bytes');
  await expect(page.locator('#status')).toHaveText('1 file ready. 1 left out: not an image, video, audio file or PDF. The originals will not be modified.');
});

test('a window drop is added to the batch, the drop target is on only while Prepare shows, and leaving turns it off', async ({ page }) => {
  await start(page, { files: [file('f1', 'a.png', 10)] });
  await open(page);
  await expect.poll(async () => (await calls(page, 'media_toolkit_drop_set_enabled')).at(-1)?.enabled).toBe(true);
  await page.locator('#v-tool [data-fi="choose"]').click();
  await expect(page.locator('#v-tool .mt-sum')).toHaveText('1 file · 10 bytes');
  await page.evaluate(() => window.__listeners['officekit-media-file-drop']({ payload: { id: 'drop1' } }));
  await expect(page.locator('#v-tool .mt-sum')).toHaveText('2 files · 4.0 KB');
  await expect(page.locator('#status')).toHaveText('1 dropped file added to the batch. The originals will not be modified.');
  await page.locator('#v-tool [data-fi="tab"][data-t="Automations"]').click();
  await expect.poll(async () => (await calls(page, 'media_toolkit_drop_set_enabled')).at(-1)?.enabled).toBe(false);
  await expect(page.locator('#v-tool')).toContainText('7 of 9 operations available in this build.');
  await page.locator('#v-tool [data-fi="tab"][data-t="Prepare"]').click();
  await open(page, 'qr_generator');
  await expect.poll(async () => (await calls(page, 'media_toolkit_drop_set_enabled')).at(-1)?.enabled).toBe(false);
});

test('a copy that expired asks for a retry, and Save as local default stores the settings', async ({ page }) => {
  const job = body => done(body, [item('f1', 'a.png')]);
  const { posts } = await start(page, { files: [file('f1', 'a.png', 2097152)], job, artifacts: { 'a-f1': 410 } });
  await open(page);
  await page.locator('#v-tool [data-fi="choose"]').click();
  await page.locator('#v-tool [data-fi="def"]').click();
  await expect.poll(() => posts.find(p => p.path === '/api/media-operation-defaults/image-optimize')?.body).toEqual({ options: { quality: 70, preserveMetadata: false } });
  await page.locator('#b-act').click();
  await expect(page.locator('#status')).toHaveText('✓ 1 image compressed. Results are ready.');
  await page.locator('#b-act').click();
  await expect(page.locator('#status')).toHaveText('0 of 1 copies saved. a_prepared.png is no longer available.');
  await expect(page.locator('#v-tool .chip-warn')).toHaveText('Needs a new copy');
  await expect(page.locator('#b-copy, #b-dl, #b-act').filter({ hasText: 'Retry a.png' })).toBeVisible();
});

test('a locked Mac asks to activate before choosing', async ({ page }) => {
  await start(page, { lic: 'locked', caps: 'down' });
  await open(page);
  await expect(page.locator('#v-tool .freeline')).toContainText('is part of the full version');
  await page.locator('#v-tool [data-fi="choose"]').click();
  await expect(page.locator('#v-activate')).toBeVisible();
  expect(await calls(page, 'file_selection_open')).toEqual([]);
});

test('without the desktop app choosing says it needs the app, and unreadable availability is said, not faked', async ({ page }) => {
  await start(page, { caps: 'down' });
  await page.evaluate(() => { window.__TAURI__.core.invoke = undefined; });
  await open(page);
  await page.locator('#v-tool [data-fi="choose"]').click();
  await expect(page.locator('#status')).toHaveText('Choose media from the OfficeKit desktop app to grant direct local access.');
  await page.locator('#v-tool [data-fi="tab"][data-t="Automations"]').click();
  await expect(page.locator('#v-tool')).toContainText('Availability unavailable.');
  });

test('Automatic: a folder prepares what is put in it, with steps, a pause and a remove; ⌃⇧C has its switch and its task', async ({ page }) => {
  await start(page);
  const sent = [], watch = { id: 'w1', folderName: 'Incoming', pipelineId: 'p1', pipelineName: 'Make smaller, then Convert', state: 'watching', processedCount: 0, lastOutcome: null };
  let list = [], recipes = [], clip = {};
  await page.route('**/api/media-pipelines', r => { const q = r.request(); if (q.method() === 'GET') return r.fulfill({ json: recipes }); const b = JSON.parse(q.postData()); sent.push(['recipe', b]); const made = { id: `p${recipes.length + 1}`, ...b, state: 'paused' }; recipes.push(made); return r.fulfill({ status: 201, json: made }); });
  await page.route('**/api/media-pipeline-triggers**', r => { const q = r.request(); if (q.method() === 'PUT') { clip = { clipboard: JSON.parse(q.postData()).pipelineId }; sent.push(['clip', clip]); } return r.fulfill({ json: clip }); });
  await page.route('**/api/media-folder-watches**', r => { const q = r.request(); if (q.method() === 'GET') return r.fulfill({ json: list }); if (q.method() === 'DELETE') { list = []; sent.push(['remove']); return r.fulfill({ status: 204 }); }
    const p = JSON.parse(q.postData()).paused; sent.push(['paused', p]); list = [{ ...watch, state: p ? 'paused' : 'watching' }]; return r.fulfill({ json: list[0] }); });
  await page.evaluate(w => { const was = window.__TAURI__.core.invoke; window.__TAURI__.core.invoke = async (c, a) => { if (c === 'media_folder_watch_open') { window.__watch = a; return w; } if (c === 'media_clipboard_hotkey_set_enabled') return a.enabled; return was(c, a); }; }, watch);
  await open(page);
  await page.getByRole('tab', { name: 'Automatic' }).click();
  await expect(page.getByLabel('What to do', { exact: true })).toHaveValue('image-optimize');
  await page.getByLabel('Add a step').selectOption({ label: 'Convert' });
  list = [watch]; await page.locator('#v-tool [data-fi="watch"]').click();
  await expect(page.locator('#v-tool .mt-watch')).toContainText('Incoming');
  const recipe = sent.find(x => x[0] === 'recipe')[1];
  expect(recipe.name).toBe('Make smaller, then Convert'); expect(recipe.media).toBe('image'); expect(recipe.operations.map(o => o.operationId)[0]).toBe('image-optimize'); expect(recipe.operations[0].options).toEqual({ quality: 70, preserveMetadata: false });
  expect(await page.evaluate(() => window.__watch)).toEqual({ pipelineId: 'p1' });
  await page.getByRole('switch', { name: 'Watch Incoming' }).click();
  await expect(page.locator('#status')).toHaveText('Incoming is paused.');
  await page.getByRole('button', { name: 'Stop watching Incoming' }).click();
  await expect(page.locator('#v-tool .mt-watch')).toHaveCount(0);
  expect(sent.filter(x => ['paused', 'remove'].includes(x[0]))).toEqual([['paused', true], ['remove']]);
  await page.getByRole('switch', { name: '⌃⇧C prepares the copied picture' }).click();
  await expect(page.locator('#status')).toHaveText('⌃⇧C is on. The clipboard is read only when you press it.');
  expect(await page.evaluate(() => localStorage.getItem('officekit.media.clipboardHotkey'))).toBe('true');
  await page.getByLabel('What ⌃⇧C does').selectOption({ label: 'Convert' });
  await expect(page.locator('#status')).toContainText('⌃⇧C now does this: Convert.');
  expect(clip).toEqual({ clipboard: 'p2' }); expect(await buttonCount(page)).toBeLessThanOrEqual(3);
});
