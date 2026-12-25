import { goTool } from './go-tool.mjs';
import { expect, test } from '@playwright/test';
import { buttonCount, openApp, rec, serveCatalogue } from './catalogue-real.mjs';

// The Media Toolkit behaviours the parked 1.0.190 browser specs asserted and no live spec did (media-action-bar,
// media-parity, media-preview, media-toolkit; ledger: docs/parity/test-migration/browser-media-audio-dictation.md).
// The shipped page runs on a stubbed shell and a stubbed media service, except the last test, which asks the real one.
const TOOLS = [rec('media_toolkit', 'Media Toolkit', 'Video & audio')];
const op = (id, formats, extra = {}) => ({ id, label: id, available: true, formats, reason: null, ...extra });
const CAPS = { version: 1, maxInputBytes: 67108864, maxBatchItems: 30, media: [
  { id: 'image', label: 'Images', operations: [op('image-optimize', ['jpeg', 'webp'], { label: 'Optimize image' }), op('image-fit-size', ['jpeg', 'webp', 'png']), op('image-watermark', ['png']), op('image-watermark-overlay', ['png'])] },
  { id: 'video', label: 'Video', operations: [op('video-optimize', ['m4v', 'mov', 'av1']), op('video-fit-size', ['m4v', 'mov', 'av1'])] },
  { id: 'pdf', label: 'PDF', operations: [op('pdf-lossless-compress', ['pdf']), op('pdf-crop', ['pdf'])] },
  { id: 'audio', label: 'Audio', operations: [op('audio-optimize', ['m4a', 'wav', 'flac', 'mp3']), op('audio-artwork', ['m4a'])] },
] };
const file = (id, name, size) => ({ id, name, size_bytes: size });
const PIXEL = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';

// selections: id → files. job(body, submission number, poll number) answers a job's status. artifacts: id → Buffer or a status.
async function start(page, { caps = CAPS, selections = {}, job = null, artifacts = {}, preview = null, link = null, realCaps = false } = {}) {
  await page.addInitScript(() => {
    Object.assign(window, { __calls: [], __listeners: {} });
    window.__TAURI__ = {
      core: { invoke: async (cmd, args) => {
        window.__calls.push({ command: cmd, args: args === undefined ? null : JSON.parse(JSON.stringify(args)) });
        if (cmd === 'license_state') return 'active';
        if (cmd === 'license_status') return { device_slots_used: 1, device_slots_allowed: 3 };
        if (cmd === 'result_save') return { state: 'saved', name: args.suggestedName };
        if (cmd === 'file_selection_open') return { id: 'sel1', displayNames: [], access: 'read' };
        if (cmd === 'file_intake_pending') return [];
        return null;
      } },
      event: { listen: async (name, fn) => { window.__listeners[name] = fn; return () => {}; }, emit: async () => {} },
    };
  });
  await serveCatalogue(page, { tools: TOOLS });
  const sent = [], previews = [], saved = {};
  const note = (req, extra = {}) => sent.push({ method: req.method(), path: new URL(req.url()).pathname, ...extra });
  if (!realCaps) for (const [path, json] of [['media-pipelines', []], ['media-pipeline-triggers', {}], ['media-folder-watches', []]]) await page.route(`**/api/${path}`, route => route.fulfill({ json }));
  if (!realCaps) await page.route('**/api/media-capabilities', route => route.fulfill({ json: caps }));
  if (!realCaps) await page.route('**/api/media-operation-defaults**', route => {
    const req = route.request(), id = decodeURIComponent(new URL(req.url()).pathname.split('/').at(-1));
    if (req.method() === 'PUT') { saved[id] = req.postDataJSON().options; note(req, { body: req.postDataJSON() }); return route.fulfill({ json: { operationId: id, options: saved[id] } }); }
    if (req.method() === 'DELETE') { for (const k of Object.keys(saved)) delete saved[k]; note(req); return route.fulfill({ status: 204 }); }
    note(req); return route.fulfill({ json: saved });
  });
  await page.route('**/api/file-selections/**', route => {
    const req = route.request(), id = new URL(req.url()).pathname.split('/')[3];
    if (req.method() === 'DELETE') { note(req); return route.fulfill({ status: 204 }); }
    return route.fulfill({ json: { id, files: selections[id] || [], offset: 0, hasMore: false } });
  });
  await page.route('**/api/media-previews/**', route => {
    const url = new URL(route.request().url()), id = url.pathname.split('/').at(-1);
    previews.push(`${id}?${url.searchParams.toString()}`);
    const answer = preview ? preview(id) : { status: 415 };
    return answer.status ? route.fulfill({ status: answer.status, json: { detail: 'No preview is available for this file type.' } }) : route.fulfill({ json: answer });
  });
  let jobs = 0, polls = 0;
  await page.route('**/api/media-jobs**', route => {
    const req = route.request(), path = new URL(req.url()).pathname;
    if (req.method() === 'POST' && path === '/api/media-jobs') { jobs += 1; polls = 0; note(req, { body: req.postDataJSON() }); return route.fulfill({ status: 202, json: { id: `job${jobs}` } }); }
    polls += 1;
    return route.fulfill({ json: job(sent.filter(x => x.path === '/api/media-jobs').at(-1).body, jobs, polls) });
  });
  await page.route('**/api/media-artifacts/**', route => {
    const a = artifacts[new URL(route.request().url()).pathname.split('/').at(-1)];
    return typeof a === 'number' ? route.fulfill({ status: a, contentType: 'text/plain', body: 'not an artifact' }) : route.fulfill({ status: 200, contentType: 'application/octet-stream', body: a || Buffer.from('bytes') });
  });
  await page.route('**/api/media-import-previews', route => { note(route.request(), { body: route.request().postDataJSON() }); return route.fulfill(link(route.request().postDataJSON())); });
  await page.route('**/api/media-watermark-stagings**', route => {
    const req = route.request(); note(req);
    return req.method() === 'DELETE' ? route.fulfill({ status: 204 }) : route.fulfill({ json: { stagingId: 'logo1', filename: 'logo.png', expiresInSeconds: 300 } });
  });
  const problems = await openApp(page);
  return { sent, previews, problems, jobsSent: () => sent.filter(x => x.path === '/api/media-jobs').map(x => x.body) };
}
const open = async page => { await goTool(page, 'media_toolkit'); await expect(page.locator('#v-tool .mt')).toBeVisible(); };
const choose = async page => { await page.locator('#v-tool [data-fi="choose"]').click(); await expect(page.locator('#v-tool .mt-strip')).toBeVisible(); };
const tool = page => page.locator('#v-tool');
const act = page => page.locator('#b-act');
const status = page => page.locator('#status');
const barButtons = page => page.locator('#abar .btn:visible').evaluateAll(all => all.map(b => b.querySelector('span').textContent));
const saves = page => page.evaluate(() => window.__calls.filter(x => x.command === 'result_save').map(x => ({ name: x.args.suggestedName, bytes: x.args.base64Data })));
const ready = (fileId, name, artifactId, extra = {}) => ({ fileId, name, state: 'ready', artifactId, outputName: name.replace(/\.\w+$/, '_prepared.webp'), inputBytes: 1024, outputBytes: 700, attributes: {}, errorCode: null, ...extra });
const done = (items, state = 'ready') => ({ id: 'job', state, phase: 'Complete', progress: items.length, total: items.length, items });

test('Prepare keeps to three buttons empty, with the link, Advanced settings and the file list open, and when done', async ({ page }) => {
  const { problems } = await start(page, { selections: { sel1: [file('f1', 'IMG_7469.HEIC', 2400000)] }, job: () => done([ready('f1', 'IMG_7469.HEIC', 'a1')]) });
  await open(page);
  // Empty: the drop zone holds Choose files…, the bar holds only the waiting action, and the link field adds no button.
  await expect(tool(page).locator('.drop button[data-fi="choose"]')).toHaveText('Choose files…');
  await expect(page.locator('#abar [data-fi="choose"]')).toHaveCount(0);
  await expect(page.locator('#b-actl')).toHaveText('Prepare');
  await expect(act(page)).toBeDisabled();
  await expect(tool(page).locator('details.mt-link')).toHaveJSProperty('open', false);
  await tool(page).locator('details.mt-link summary').click();
  await expect(tool(page).getByLabel('Public HTTPS media link')).toBeVisible();
  expect(await buttonCount(page)).toBe(2);
  // One file: the drop zone gives way to the strip, the task follows the file, and the bar names the task and the count.
  await choose(page);
  await expect(tool(page).locator('.drop')).toHaveCount(0);
  await expect(tool(page).locator('.mt-sum')).toHaveText('1 file · 2.4 MB');
  await expect(tool(page).locator('.ttabs [data-fi="kind"]')).toHaveCount(0);
  await expect(tool(page).locator('.mt-tile[data-t="image-optimize"]')).toHaveAttribute('aria-pressed', 'true');
  await expect(act(page)).toBeEnabled();
  expect(await barButtons(page)).toEqual(['Make 1 image smaller']);
  await expect(tool(page).locator('details.mt-adv')).toHaveJSProperty('open', false);
  await tool(page).locator('details.mt-adv summary').click();
  await expect(tool(page).getByLabel('Operation settings as JSON')).toBeVisible();
  await tool(page).locator('.mt-strip [data-fi="panel"]').click();
  await expect(tool(page).locator('.mt-panel')).toBeVisible();
  await expect(tool(page).locator('.mt-panel a[data-fi="add"]')).toHaveText('Add files…');
  await expect(tool(page).locator('.mt-panel details.mt-link')).toBeVisible();
  expect(await buttonCount(page)).toBe(1);
  await tool(page).locator('.mt-panel [data-fi="panel"]').click();
  await expect(tool(page).locator('.mt-panel')).toHaveCount(0);
  await expect(tool(page).locator('.mt-strip')).toBeVisible();
  // Done: the action leaves the bar and Download is the one button.
  await act(page).click();
  await expect(tool(page).locator('.mt-done h2')).toHaveText('1 image compressed');
  expect(await barButtons(page)).toEqual(['Download image']);
  expect(await buttonCount(page)).toBe(1);
  expect(problems).toEqual([]);
});

test('each kind keeps its own settings, and after a failed file is tried again both results are on the card', async ({ page }) => {
  const job = (body, n) => n === 1
    ? done([ready('f1', 'photo.jpg', 'a1', { outputName: 'photo_prepared.jpg' }), { fileId: 'f2', name: 'voice.wav', state: 'failed', errorCode: 'conversion_failed' }], 'partial')
    : done([ready('f2', 'voice.wav', 'a2', { outputName: 'voice_prepared.flac', inputBytes: 2000, outputBytes: 1800 })]);
  const { jobsSent } = await start(page, { selections: { sel1: [file('f1', 'photo.jpg', 1000), file('f2', 'voice.wav', 2000)] }, job });
  await open(page);
  await choose(page);
  await expect(tool(page).locator('.ttabs [data-fi="kind"]')).toHaveText(['Images · 1 · Make smaller', 'Audio · 1 · Make smaller']);
  await expect(act(page)).toHaveText(/Make 2 files smaller/);
  await tool(page).locator('[data-fk="o:quality"]').fill('65');
  await tool(page).locator('[data-fi="kind"][data-k="audio"]').click();
  await tool(page).getByLabel('Result format').selectOption('flac');
  await tool(page).locator('[data-fk="o:bitrateKbps"]').fill('128');
  await tool(page).locator('[data-fi="kind"][data-k="image"]').click();
  await expect(tool(page).locator('[data-fk="o:quality"]')).toHaveValue('65');
  await act(page).click();
  await expect(status(page)).toHaveText('✓ 1 of 2 files ready · 1 failed');
  await expect(tool(page).locator('.mt-done h2')).toHaveText('1 of 2 files ready');
  const failed = tool(page).locator('.mt-done .li', { hasText: 'voice.wav' });
  await expect(failed.locator('.fi-bad')).not.toBeEmpty();
  await expect(failed.locator('[data-fi="retry"]')).toHaveText('Try this file again');
  expect(await barButtons(page)).toEqual(['Download file']);
  expect(jobsSent()[0].items.map(x => x.operations[0])).toEqual([
    { operationId: 'image-optimize', options: { quality: 65, preserveMetadata: false } },
    { operationId: 'audio-optimize', options: { targetFormat: 'flac', bitrateKbps: 128 } }]);
  await failed.locator('[data-fi="retry"]').click();
  await expect(tool(page).locator('.mt-done h2')).toHaveText('2 files ready');
  expect(jobsSent()[1].items.map(x => x.source.fileId)).toEqual(['f2']);
  await expect(tool(page).locator('.mt-done .li b')).toHaveText(['photo_prepared.jpg', 'voice_prepared.flac']);
  await expect(tool(page).locator('.mt-done [data-fi="save1"]')).toHaveCount(2);
  expect(await barButtons(page)).toEqual(['Download 2 files']);
  await expect(tool(page).locator('.mt-done [data-fi="more"]')).toHaveText('Prepare more files');
});

test('a logo is staged once for one job, a file that is not a logo is refused, and an unticked file is left out', async ({ page }) => {
  const { sent, jobsSent } = await start(page, { selections: { sel1: [file('f1', 'photo.jpg', 1000), file('f2', 'voice.wav', 2000)] }, job: () => done([ready('f1', 'photo.jpg', 'a1')]) });
  await open(page);
  await choose(page);
  await tool(page).locator('.mt-strip [data-fi="panel"]').click();
  await tool(page).getByRole('checkbox', { name: 'Prepare voice.wav', exact: true }).click();
  await tool(page).locator('.mt-panel [data-fi="panel"]').click();
  await tool(page).locator('.mt-tile[data-t="image-watermark"]').click();
  await tool(page).locator('[data-fk="variant"][data-v="Logo"]').click();
  const pick = async upload => { const [chooser] = await Promise.all([page.waitForEvent('filechooser'), tool(page).locator('[data-fi="logo"]').click()]); await chooser.setFiles(upload); };
  await pick({ name: 'notes.txt', mimeType: 'text/plain', buffer: Buffer.from('not a logo') });
  await expect(tool(page).locator('.help[data-tone="bad"]')).toHaveText('Choose a PNG, JPEG or WebP logo up to 5 MB.');
  expect(sent.filter(x => x.path.startsWith('/api/media-watermark-stagings'))).toEqual([]);
  await pick({ name: 'logo.png', mimeType: 'image/png', buffer: Buffer.from('explicit logo fixture') });
  await expect(tool(page)).toContainText('logo.png · ready for one job · expires in five minutes');
  expect(sent.filter(x => x.path.startsWith('/api/media-watermark-stagings')).map(x => x.method)).toEqual(['POST']);
  await expect(act(page)).toHaveText(/Watermark 1 image/);
  await act(page).click();
  await expect(tool(page).locator('.mt-done h2')).toHaveText('1 image watermarked');
  expect(jobsSent()).toEqual([{ watermarkStagingId: 'logo1', items: [{ source: { kind: 'selection', selectionId: 'sel1', fileId: 'f1' },
    operations: [{ operationId: 'image-watermark-overlay', options: { placement: 'bottom-right', marginPercent: 4, sizePercent: 18, opacityPercent: 72 } }] }] }]);
  // The grant was for that job: another run needs the logo again.
  await tool(page).locator('.mt-done [data-fi="again"]').click();
  await expect(tool(page)).toContainText('Logo submitted for this job. Choose it again for another run.');
  await act(page).click();
  await expect(status(page)).toHaveText('Choose a logo before preparing watermark copies.');
  expect(jobsSent()).toHaveLength(1);
});

test('each file shows its own picture, frame or sound shape, read once; one without a preview keeps its type tile', async ({ page }) => {
  const preview = id => ({
    p1: { kind: 'image', width: 4032, height: 3024, contentType: 'image/png', dataBase64: PIXEL },
    p2: { status: 415 },
    p3: { kind: 'image', width: 10, height: 10, contentType: 'image/svg+xml', dataBase64: PIXEL },
    v1: { kind: 'video', width: 1920, height: 1080, durationSeconds: 84.4, contentType: 'image/png', dataBase64: PIXEL },
    s1: { kind: 'audio', durationSeconds: 728.2, peaks: [10, 60, 100, 40, 80, 20] },
  }[id]);
  const files = [file('p1', 'beach.png', 830000), file('p2', 'scan.jxl', 1100000), file('p3', 'odd.webp', 500), file('v1', 'holiday.mp4', 50500000), file('s1', 'interview.m4a', 6700000)];
  const { previews } = await start(page, { selections: { sel1: files }, preview });
  await open(page);
  await choose(page);
  const looks = tool(page).locator('.mt-looks figure');
  await expect(looks).toHaveCount(3);
  await expect(looks.nth(0).locator('img')).toHaveAttribute('src', `data:image/png;base64,${PIXEL}`);
  await expect(looks.nth(0).locator('figcaption')).toHaveText('beach.png830.0 KB · 4032 × 3024 px');
  await expect(looks.nth(1).locator('.ftype')).toHaveText(/jxl/i);
  // Only a PNG or JPEG the service made is drawn; anything else stays a type tile.
  await expect(looks.nth(2).locator('.ftype')).toHaveText(/webp/i);
  await expect(tool(page).locator('.mt-looks img')).toHaveCount(1);
  await tool(page).locator('[data-fi="kind"][data-k="video"]').click();
  await expect(tool(page).locator('.mt-looks img')).toHaveCount(1);
  await tool(page).locator('[data-fi="kind"][data-k="audio"]').click();
  await expect(tool(page).locator('.mt-looks .mt-peaks i')).toHaveCount(6);
  // Redraws (tabs, the file list) never ask for a preview twice.
  await tool(page).locator('[data-fi="kind"][data-k="image"]').click();
  await tool(page).locator('.mt-strip [data-fi="panel"]').click();
  await tool(page).locator('.mt-panel [data-fi="panel"]').click();
  await expect(tool(page).locator('.mt-looks img')).toHaveCount(1);
  expect(previews.slice().sort()).toEqual(['p1?size=640', 'p2?size=640', 'p3?size=640', 's1?size=640', 'v1?size=640']);
});

test('a drop that cannot be added keeps the batch and releases only the dropped files', async ({ page }) => {
  const { sent } = await start(page, { selections: { sel1: [file('f1', 'existing.png', 512)], dropbad: [file('d1', 'notes.txt', 1024)] } });
  await open(page);
  await choose(page);
  await expect(tool(page).locator('.mt-sum')).toHaveText('1 file · 512 bytes');
  await page.evaluate(() => window.__listeners['officekit-media-file-drop']({ payload: { id: 'dropbad' } }));
  await expect(status(page)).toHaveText('This tool works on images, videos, audio and PDFs. That file is something else.');
  await expect(tool(page).locator('.mt-sum')).toHaveText('1 file · 512 bytes');
  await expect(act(page)).toHaveText(/Make 1 image smaller/);
  await expect.poll(() => sent.filter(x => x.method === 'DELETE').map(x => x.path)).toEqual(['/api/file-selections/dropbad']);
});

test('settings saved for next time are kept by the local service, used again, listed under Automatic and forgotten on request', async ({ page }) => {
  const { sent } = await start(page, { selections: { sel1: [file('f1', 'photo.png', 1024)] } });
  await open(page);
  await choose(page);
  const quality = tool(page).locator('[data-fk="o:quality"]');
  await expect(quality).toHaveValue('82');
  await quality.fill('71');
  await tool(page).locator('[data-fi="def"]').click();
  await expect(page.locator('#toast')).toHaveText('Saved a local default for Optimize image. No files or media are stored.');
  await expect(tool(page).locator('.chip-n')).toHaveText('Saved');
  expect(sent.find(x => x.method === 'PUT')).toEqual({ method: 'PUT', path: '/api/media-operation-defaults/image-optimize', body: { options: { quality: 71, preserveMetadata: false } } });
  // Another task and back: the saved setting, not the built-in one.
  await quality.fill('40');
  await tool(page).locator('.mt-tile[data-t="image-fit-size"]').click();
  await tool(page).locator('.mt-tile[data-t="image-watermark"]').click();
  await tool(page).locator('.mt-tile[data-t="image-optimize"]').click();
  await expect(quality).toHaveValue('71');
  await tool(page).getByRole('tab', { name: 'Automatic' }).click();
  const savedCard = tool(page).locator('.mt-ac', { has: page.locator('h2', { hasText: /^Settings you saved$/ }) });
  await expect(savedCard.locator('.mt-wrow b')).toHaveText(['Make smaller']);
  await savedCard.locator('[data-fi="cleardef"]').click();
  await expect(page.locator('#toast')).toHaveText('Saved operation defaults cleared.');
  await expect(savedCard).toHaveCount(0);
  expect(sent.filter(x => x.path.startsWith('/api/media-operation-defaults')).map(x => x.method)).toEqual(['GET', 'PUT', 'DELETE']);
  await tool(page).getByRole('tab', { name: 'Prepare' }).click();
  await tool(page).locator('.mt-tile[data-t="image-fit-size"]').click();
  await tool(page).locator('.mt-tile[data-t="image-watermark"]').click();
  await tool(page).locator('.mt-tile[data-t="image-optimize"]').click();
  await expect(quality).toHaveValue('82');
});

test('each task shows its own typed settings and the formats this Mac offers, and the job gets what the fields say', async ({ page }) => {
  const files = [file('f1', 'photo.png', 1024), file('f2', 'doc.pdf', 2048), file('f3', 'voice.m4a', 4096), file('f4', 'clip.mov', 4096)];
  const { jobsSent } = await start(page, { selections: { sel1: files }, job: body => done(body.items.map((x, i) => ready(x.source.fileId, files[i].name, `a${i}`))) });
  await open(page);
  await choose(page);
  await expect(tool(page).locator('.ttabs [data-fi="kind"]')).toHaveCount(4);
  const kind = k => tool(page).locator(`[data-fi="kind"][data-k="${k}"]`).click();
  const tile = id => tool(page).locator(`.mt-tile[data-t="${id}"]`).click();
  const field = key => tool(page).locator(`[data-fk="o:${key}"]`);
  // Images: a size target is typed in MB and sent in bytes.
  await tile('image-fit-size');
  await expect(tool(page).getByLabel('Target size (MB)')).toHaveValue('2');
  await expect(field('targetBytes')).toHaveAttribute('step', 'any');
  await field('targetBytes').fill('5.25');
  await expect(tool(page).getByLabel('Result format').locator('option')).toHaveText(['JPEG', 'WebP', 'PNG']);
  // PDF: the profile and page sizes are closed lists, and a PDF has no result format.
  await kind('pdf');
  await expect(field('profile').locator('option')).toHaveText(['FAST', 'BALANCED', 'MAXIMUM']);
  await expect(tool(page).getByLabel('Result format')).toHaveCount(0);
  await tile('pdf-crop');
  await expect(field('pageSize').locator('option')).toHaveText(['A4', 'LETTER', 'MOBILE', 'TABLET']);
  await field('pageSize').selectOption('letter');
  // Audio: bounds come from the operation's rules, the formats from this Mac.
  await kind('audio');
  await tile('audio-artwork');
  await expect(field('maxEdge')).toHaveValue('1024');
  await expect(field('maxEdge')).toHaveAttribute('min', '64');
  await expect(field('maxEdge')).toHaveAttribute('max', '4096');
  await tile('audio-optimize');
  await expect(tool(page).getByLabel('Result format').locator('option')).toHaveText(['M4A', 'WAV', 'FLAC', 'MP3']);
  await tool(page).getByLabel('Result format').selectOption('wav');
  await expect(field('bitrateKbps')).toHaveAttribute('max', '640');
  // Video: AV1 is offered because this Mac reported it, on both video tasks that write a format.
  await kind('video');
  await expect(tool(page).getByLabel('Result format').locator('option')).toHaveText(['MP4 (.m4v)', 'MOV', 'AV1']);
  await tile('video-fit-size');
  await expect(tool(page).getByLabel('Result format').locator('option[value="av1"]')).toBeAttached();
  await tool(page).getByLabel('Result format').selectOption('av1');
  // Four kinds that each do something else share only "Prepare".
  await expect(act(page)).toHaveText(/Prepare 4 files/);
  await act(page).click();
  await expect(tool(page).locator('.mt-done h2')).toBeVisible();
  expect(jobsSent()[0].items.map(x => x.operations[0])).toEqual([
    { operationId: 'image-fit-size', options: { targetBytes: 5250000, targetFormat: 'webp', minQuality: 30, maxQuality: 90 } },
    { operationId: 'pdf-crop', options: { pageSize: 'letter' } },
    { operationId: 'audio-optimize', options: { targetFormat: 'wav', bitrateKbps: 192 } },
    { operationId: 'video-fit-size', options: { targetFormat: 'av1', targetBytes: 20000000, quality: 'balanced' } }]);
});

test('a size target that was not met is said on the result, and Download saves every copy under its own name with its own bytes', async ({ page }) => {
  const first = Buffer.from('RIFF0000WEBPfirst-image-bytes'), second = Buffer.from('RIFF0000WEBPsecond-image-bytes');
  const job = () => done([ready('f1', 'first.png', 'a1', { attributes: { target_bytes: 512, target_met: false, quality: 30 } }), ready('f2', 'second.png', 'a2', { inputBytes: 2048, outputBytes: 400, attributes: { target_bytes: 512, target_met: true } })]);
  await start(page, { selections: { sel1: [file('f1', 'first.png', 1024), file('f2', 'second.png', 2048)] }, job, artifacts: { a1: first, a2: second } });
  await open(page);
  await choose(page);
  await tool(page).locator('.mt-tile[data-t="image-fit-size"]').click();
  await expect(act(page)).toHaveText(/Fit 2 images/);
  await act(page).click();
  await expect(tool(page).locator('.mt-done h2')).toHaveText('2 images fitted to size');
  const rows = tool(page).locator('.mt-done .li');
  await expect(rows.nth(0)).toContainText('1.0 KB → 700 bytes · 32% smaller · target not met (700 bytes / 512 bytes)');
  await expect(rows.nth(1)).toContainText('size target met');
  expect(await barButtons(page)).toEqual(['Download 2 images']);
  expect(await buttonCount(page)).toBe(1);
  await act(page).click();
  await expect.poll(async () => (await saves(page)).length).toBe(2);
  expect(await saves(page)).toEqual([{ name: 'first_prepared.webp', bytes: first.toString('base64') }, { name: 'second_prepared.webp', bytes: second.toString('base64') }]);
  await expect(tool(page).locator('.mt-done .chip-ok')).toHaveText(['Saved', 'Saved']);
});

test('one expired copy keeps the copy already saved, and its Retry prepares and saves only that file', async ({ page }) => {
  const first = Buffer.from('RIFF0000WEBPfirst-image-bytes'), fresh = Buffer.from('RIFF0000WEBPfresh-second-image-bytes');
  const job = (body, n) => n === 1 ? done([ready('f1', 'first.png', 'a1'), ready('f2', 'second.png', 'gone')]) : done([ready('f2', 'second.png', 'a3')]);
  const { jobsSent } = await start(page, { selections: { sel1: [file('f1', 'first.png', 1024), file('f2', 'second.png', 2048)] }, job, artifacts: { a1: first, gone: 404, a3: fresh } });
  await open(page);
  await choose(page);
  await act(page).click();
  await expect(act(page)).toHaveText(/Download 2 images/);
  await act(page).click();
  await expect(status(page)).toHaveText('1 of 2 copies saved. second_prepared.webp is no longer available.');
  expect(await saves(page)).toEqual([{ name: 'first_prepared.webp', bytes: first.toString('base64') }]);
  const rows = tool(page).locator('.mt-done .li');
  await expect(rows.nth(0).locator('.chip-ok')).toHaveText('Saved');
  await expect(rows.nth(1).locator('.chip-warn')).toHaveText('Needs a new copy');
  await expect(rows.nth(1)).toContainText('Retry this file to prepare a fresh copy.');
  expect(await barButtons(page)).toEqual(['Retry second.png']);
  expect(await buttonCount(page)).toBe(1);
  await act(page).click();
  await expect(tool(page).locator('.mt-done')).not.toContainText('Needs a new copy');
  expect(jobsSent()).toHaveLength(2);
  expect(jobsSent()[1].items.map(x => x.source.fileId)).toEqual(['f2']);
  await expect(rows.nth(0).locator('.chip-ok')).toHaveText('Saved');
  // The bar offers the download of the fresh copy (ui-tests/gaps-media.spec.mjs saves it from there); its own row saves it too.
  expect(await barButtons(page)).toEqual(['Download image']);
  await expect(tool(page).locator('.mt-done [data-fi="save1"]')).toHaveCount(1);
  await rows.nth(1).locator('[data-fi="save1"]').click();
  await expect.poll(async () => (await saves(page)).length).toBe(2);
  expect((await saves(page))[1]).toEqual({ name: 'second_prepared.webp', bytes: fresh.toString('base64') });
  await expect(tool(page).locator('.mt-done .chip-ok')).toHaveCount(2);
});

test('a YouTube link is refused in the service’s words and adds nothing; a real file link is checked first and fetched only by the job', async ({ page }) => {
  const detail = "This is a YouTube page, not a video file. OfficeKit can't download from YouTube or X. Download your own video from YouTube Studio or your X archive, then drop the file here.";
  const link = body => /youtube/.test(body.url) ? { status: 422, json: { detail } } : { json: { importId: 'imp1', host: 'example.org', contentType: 'image/webp', sizeBytes: 2000000, expiresInSeconds: 300 } };
  const { sent, jobsSent } = await start(page, { link, job: () => done([{ fileId: null, name: 'photo.webp', state: 'ready', artifactId: 'a1', outputName: 'photo_prepared.webp', inputBytes: 2000000, outputBytes: 1000000 }]) });
  await open(page);
  await tool(page).locator('details.mt-link summary').click();
  const url = tool(page).getByLabel('Public HTTPS media link'), check = tool(page).locator('[data-fi="check"]');
  await expect(check).toHaveText('Check link');
  await check.click();
  await expect(tool(page).locator('.fi-chk[data-tone="bad"]')).toHaveText('Enter a public HTTPS media link.');
  expect(sent.filter(x => x.path === '/api/media-import-previews')).toEqual([]);
  await url.fill('https://www.youtube.com/watch?v=abc123');
  await check.click();
  await expect(tool(page).locator('.fi-chk[data-tone="bad"]')).toHaveText(detail);
  expect(sent.filter(x => x.path === '/api/media-import-previews').map(x => x.body)).toEqual([{ url: 'https://www.youtube.com/watch?v=abc123' }]);
  await expect(tool(page).locator('.drop')).toBeVisible();
  await expect(tool(page).locator('.mt-strip')).toHaveCount(0);
  await expect(page.locator('#b-actl')).toHaveText('Prepare');
  await expect(act(page)).toBeDisabled();
  await url.fill('https://example.org/photo.webp');
  await check.click();
  await expect(tool(page).locator('.mt-sum')).toHaveText('1 file · 2.0 MB · link from example.org, fetched when you prepare');
  await tool(page).locator('.mt-strip [data-fi="panel"]').click();
  await expect(tool(page).locator('.fi-fbar b')).toHaveText('example.org · image/webp · 2.0 MB · expires in 300 seconds');
  await expect(tool(page).locator('.fi-fbar [data-fi="unlink"]')).toHaveText('Remove link');
  await tool(page).locator('.mt-panel p [data-fi="panel"]').click();
  expect(jobsSent()).toEqual([]);
  await expect(act(page)).toHaveText(/Make 1 image smaller/);
  await act(page).click();
  // The job had only the link, and its result card is drawn all the same (ui-tests/gaps-media.spec.mjs has the rest).
  await expect(tool(page).locator('.mt-done h2')).toHaveText('1 image compressed');
  await expect(status(page)).toHaveText('✓ 1 image compressed. Results are ready.');
  expect(await barButtons(page)).toEqual(['Download image']);
  expect(jobsSent()).toEqual([{ items: [{ source: { kind: 'import', importId: 'imp1' }, operations: [{ operationId: 'image-optimize', options: { quality: 82, preserveMetadata: false } }] }] }]);
});

test('a paused watched folder is switched back on', async ({ page }) => {
  await start(page);
  const watch = { id: 'w1', folderName: 'Incoming', pipelineId: 'p1', pipelineName: 'Make smaller', state: 'paused', processedCount: 3, lastOutcome: null };
  const patches = [];
  await page.route('**/api/media-pipelines', r => r.fulfill({ json: [] }));
  await page.route('**/api/media-pipeline-triggers**', r => r.fulfill({ json: {} }));
  await page.route('**/api/media-folder-watches**', r => {
    if (r.request().method() !== 'PATCH') return r.fulfill({ json: [watch] });
    patches.push([new URL(r.request().url()).pathname, r.request().postDataJSON()]);
    return r.fulfill({ json: { ...watch, state: r.request().postDataJSON().paused ? 'paused' : 'watching' } });
  });
  await open(page);
  await tool(page).getByRole('tab', { name: 'Automatic' }).click();
  const row = tool(page).locator('.mt-watch .mt-wrow');
  await expect(row).toContainText('Make smaller · 3 prepared');
  const sw = tool(page).getByRole('switch', { name: 'Watch Incoming' });
  await expect(sw).toHaveAttribute('aria-checked', 'false');
  await sw.click();
  await expect(status(page)).toHaveText('Watching Incoming again.');
  await expect(sw).toHaveAttribute('aria-checked', 'true');
  expect(patches).toEqual([['/api/media-folder-watches/w1', { paused: false }]]);
  expect(await buttonCount(page)).toBeLessThanOrEqual(3);
});

test('real service: Automatic counts this Mac’s operations and offers only the ones it can run', async ({ page, request }) => {
  const api = `http://127.0.0.1:${process.env.OFFICEKIT_UI_TEST_API_PORT || '19873'}`;
  const answer = await request.get(`${api}/api/media-capabilities`, { headers: { authorization: `Bearer ${process.env.OFFICEKIT_UI_TEST_TOKEN}` } });
  expect(answer.ok()).toBe(true);
  const all = (await answer.json()).media.flatMap(m => m.operations), can = all.filter(o => o.available).map(o => o.id);
  expect(all.map(o => o.id)).toContain('pdf-uncrop');
  const { problems } = await start(page, { realCaps: true });
  await open(page);
  await tool(page).getByRole('tab', { name: 'Automatic' }).click();
  await expect(tool(page).locator('details.mt-link')).toContainText(`${can.length} of ${all.length} operations available in this build.`);
  const offered = await tool(page).getByLabel('What to do', { exact: true }).locator('option').evaluateAll(list => list.map(o => o.value));
  expect(offered.length).toBeGreaterThan(0);
  expect(offered.filter(id => !can.includes(id))).toEqual([]);
  expect(problems).toEqual([]);
});
