import { goTool } from './go-tool.mjs';
import { expect, test } from '@playwright/test';
import { buttonCount, noHorizontalOverflow, openApp, rec, serveCatalogue } from './catalogue-real.mjs';

// The Media Toolkit behaviours of 1.0.190 that the redesigned window had lost and that were put back on 2026-12-25
// (owner decision; ledger: docs/parity/test-migration/node-media-images-dictation.md › Gaps › Media, audio and meetings:
// preset zones, saved pipelines, the Windows drop target, "Latest outcome"). Each test brings back what the parked
// browser spec asserted (legacy/ui-tests/media-toolkit.spec.mjs), on the shipped page with a stubbed shell and a stubbed
// media service.
const TOOLS = [rec('media_toolkit', 'Media Toolkit', 'Video & audio')];
const op = (id, formats, extra = {}) => ({ id, label: id, available: true, formats, reason: null, ...extra });
const CAPS = { version: 1, maxInputBytes: 67108864, maxBatchItems: 30, media: [
  { id: 'image', label: 'Images', operations: [op('image-optimize', ['jpeg', 'webp'], { label: 'Optimize image' }), op('image-resize', ['jpeg', 'webp', 'png']), op('image-strip-metadata', ['jpeg', 'png']), op('image-crop', ['jpeg'], { available: false, reason: 'Not in this build.' })] },
  { id: 'video', label: 'Video', operations: [op('video-optimize', ['m4v', 'mov'])] },
  { id: 'pdf', label: 'PDF', operations: [op('pdf-lossless-compress', ['pdf'])] },
  { id: 'audio', label: 'Audio', operations: [op('audio-optimize', ['m4a', 'wav', 'flac', 'mp3'])] },
] };
const file = (id, name, size) => ({ id, name, size_bytes: size });
const uuid = n => `${String(n).repeat(8)}-${String(n).repeat(4)}-4${String(n).repeat(3)}-8${String(n).repeat(3)}-${String(n).repeat(12)}`;

// selections: id → files. pipelines, triggers and zones are what the local service has saved; the routes change them as
// the real ones do. job(body, submission number, poll number) answers a job's status. deletable(id) → a refusal, or nothing.
async function start(page, { selections = {}, pipelines = [], triggers = {}, zones = [], job = null, deletable = () => null, before = null } = {}) {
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
  if (before) await page.addInitScript(before);
  await serveCatalogue(page, { tools: TOOLS });
  const state = { pipelines: pipelines.slice(), triggers: { ...triggers }, zones: zones.slice() }, sent = [], log = [];
  for (const [path, json] of [['media-folder-watches', []], ['media-operation-defaults', {}]]) await page.route(`**/api/${path}`, route => route.fulfill({ json }));
  await page.route('**/api/media-capabilities', route => route.fulfill({ json: CAPS }));
  await page.route('**/api/media-pipeline-triggers**', route => route.fulfill({ json: state.triggers }));
  await page.route('**/api/media-pipelines**', route => {
    const req = route.request(), id = new URL(req.url()).pathname.split('/')[3];
    if (req.method() === 'GET') return route.fulfill({ json: state.pipelines });
    log.push([req.method(), new URL(req.url()).pathname, req.postDataJSON()]);
    if (req.method() === 'POST') { const made = { id: uuid(state.pipelines.length + 5), ...req.postDataJSON(), state: 'paused' }; state.pipelines.push(made); return route.fulfill({ status: 201, json: made }); }
    const refusal = deletable(id);
    if (refusal) return route.fulfill({ status: 409, json: { detail: refusal } });
    state.pipelines = state.pipelines.filter(p => p.id !== id);
    return route.fulfill({ status: 204 });
  });
  await page.route('**/api/media-preset-zones**', route => {
    const req = route.request(), id = new URL(req.url()).pathname.split('/')[3];
    if (req.method() === 'GET') return route.fulfill({ json: state.zones });
    log.push([req.method(), new URL(req.url()).pathname, req.postDataJSON()]);
    if (req.method() === 'POST') { const made = { id: uuid(9), ...req.postDataJSON(), enabled: false }; state.zones.push(made); return route.fulfill({ status: 201, json: made }); }
    if (req.method() === 'PATCH') { state.zones = state.zones.map(z => (z.id === id ? { ...z, ...req.postDataJSON() } : z)); return route.fulfill({ json: state.zones.find(z => z.id === id) }); }
    state.zones = state.zones.filter(z => z.id !== id);
    return route.fulfill({ status: 204 });
  });
  await page.route('**/api/file-selections/**', route => {
    const req = route.request(), id = new URL(req.url()).pathname.split('/')[3];
    if (req.method() === 'DELETE') { log.push(['DELETE', new URL(req.url()).pathname, null]); return route.fulfill({ status: 204 }); }
    return route.fulfill({ json: { id, files: selections[id] || [], offset: 0, hasMore: false } });
  });
  await page.route('**/api/media-previews/**', route => route.fulfill({ status: 415, json: { detail: 'No preview is available for this file type.' } }));
  let jobs = 0, polls = 0;
  await page.route('**/api/media-jobs**', route => {
    const req = route.request(), path = new URL(req.url()).pathname;
    if (req.method() === 'POST' && path === '/api/media-jobs') { jobs += 1; polls = 0; sent.push(req.postDataJSON()); return route.fulfill({ status: 202, json: { id: `job${jobs}` } }); }
    polls += 1;
    return route.fulfill({ json: job(sent.at(-1), jobs, polls) });
  });
  const problems = await openApp(page);
  return { sent, log, state, problems };
}
const open = async page => { await goTool(page, 'media_toolkit'); await expect(page.locator('#v-tool .mt')).toBeVisible(); };
const choose = async page => { await page.locator('#v-tool [data-fi="choose"]').click(); await expect(page.locator('#v-tool .mt-strip')).toBeVisible(); };
const automatic = async page => { await page.getByRole('tab', { name: 'Automatic' }).click(); await expect(page.locator('#v-tool .mt-ac').first()).toBeVisible(); };
const tool = page => page.locator('#v-tool');
const act = page => page.locator('#b-act');
const status = page => page.locator('#status');
const calls = (page, cmd) => page.evaluate(c => window.__calls.filter(x => x.command === c).map(x => x.args), cmd);
const drop = (page, payload) => page.evaluate(p => window.__listeners['officekit-media-file-drop']({ payload: p }), payload);
const ready = (fileId, name, extra = {}) => ({ fileId, name, state: 'ready', artifactId: `a-${fileId}`, outputName: name.replace(/\.\w+$/, '_prepared.png'), inputBytes: 1024, outputBytes: 700, attributes: {}, errorCode: null, ...extra });
const done = (items, state = 'ready') => ({ id: 'job', state, phase: 'Complete', progress: items.filter(x => x.state === 'ready').length, total: items.length, items });
const PIPE = { id: uuid(7), name: 'Web images', media: 'image', operations: [{ operationId: 'image-resize', options: { maxWidth: 1600, maxHeight: 1600 } }, { operationId: 'image-strip-metadata', options: {} }], outputNameTemplate: '{name}_web.{ext}', state: 'paused' };

/* ── the Windows drop target ── */
test('on Windows the drop target is sent in physical pixels, so it covers the Prepare area on a scaled display', async ({ page }) => {
  await start(page, { before: () => { Object.defineProperty(navigator, 'platform', { get: () => 'Win32' }); Object.defineProperty(window, 'devicePixelRatio', { get: () => 1.5 }); } });
  await open(page);
  await expect.poll(async () => (await calls(page, 'media_toolkit_drop_set_enabled')).at(-1)?.enabled).toBe(true);
  const box = await tool(page).locator('.mt').boundingBox(), sent = (await calls(page, 'media_toolkit_drop_set_enabled')).at(-1);
  expect(sent.x).toBeCloseTo(box.x * 1.5, 0); expect(sent.y).toBeCloseTo(box.y * 1.5, 0);
  expect(sent.width).toBeCloseTo(box.width * 1.5, 0); expect(sent.height).toBeCloseTo(box.height * 1.5, 0);
  expect(sent.targets).toEqual([]);
});

/* ── saved pipelines ── */
const pipeCard = page => tool(page).locator('.mt-ac', { has: page.getByRole('heading', { name: 'Saved pipelines' }) });
const pipeRow = (page, id) => pipeCard(page).locator(`[data-pipe="${id}"]`);
const CROP = { id: uuid(6), name: 'Crop first', media: 'image', operations: [{ operationId: 'image-crop', options: {} }], outputNameTemplate: null, state: 'paused' };

test('saved pipelines are listed; one is used on chosen files, runs all its steps under its naming pattern, and Clear gives the tasks back', async ({ page }) => {
  const { sent } = await start(page, { pipelines: [PIPE, CROP], selections: { sel1: [file('f1', 'photo.png', 1024), file('f2', 'second.jpg', 2048)] },
    job: body => done(body.items.map((x, i) => ready(x.source.fileId, ['photo.png', 'second.jpg'][i]))) });
  await open(page);
  await automatic(page);
  await expect(pipeRow(page, PIPE.id)).toContainText('Web images');
  await expect(pipeRow(page, PIPE.id)).toContainText('IMAGE · Resize → Remove metadata · {name}_web.{ext}');
  await expect(pipeRow(page, PIPE.id)).toContainText('Paused');
  await expect(pipeRow(page, CROP.id)).toContainText('has a step this Mac cannot run');
  await expect(pipeRow(page, CROP.id).getByRole('button', { name: 'Use pipeline: Crop first' })).toBeDisabled();
  expect(await buttonCount(page)).toBeLessThanOrEqual(3);
  expect(await noHorizontalOverflow(page)).toBe(true);
  await pipeRow(page, PIPE.id).getByRole('button', { name: 'Use pipeline: Web images' }).click();
  await expect(page.getByRole('tab', { name: 'Prepare' })).toHaveAttribute('aria-selected', 'true');
  await expect(status(page)).toHaveText('“Web images” selected. It runs locally and remains paused for automatic triggers.');
  await expect(tool(page).locator('.mt-pipe')).toContainText('“Web images” selected');
  await expect(act(page)).toBeDisabled();
  await choose(page);
  await expect(tool(page).locator('.mt-pipe')).toContainText('IMAGE · Resize → Remove metadata · {name}_web.{ext} · It runs locally and remains paused for automatic triggers.');
  await expect(tool(page).locator('.mt-tile')).toHaveCount(0);
  await expect(tool(page).getByText('Advanced settings')).toHaveCount(0);
  await expect(act(page)).toHaveText(/Prepare 2 files/);
  expect(await buttonCount(page)).toBeLessThanOrEqual(3);
  await act(page).click();
  await expect(tool(page).locator('.mt-done')).toBeVisible();
  await expect(tool(page).locator('.mt-done h2')).toHaveText('2 images prepared');
  expect(sent).toHaveLength(1);
  expect(sent[0].items).toEqual(['f1', 'f2'].map(fileId => ({ source: { kind: 'selection', selectionId: 'sel1', fileId }, operations: PIPE.operations, outputNameTemplate: '{name}_web.{ext}' })));

  await automatic(page);
  await expect(tool(page).locator('[data-mt="latest"]')).toHaveText(/ · Web images · 2 of 2 files · ready\. Detailed results are shown in Prepare\.$/);
  await expect(pipeRow(page, PIPE.id).getByRole('button', { name: 'Selected: Web images' })).toBeVisible();

  // Back on Prepare, "Change the tasks" shows the pipeline again; Clear gives the tasks and their settings back.
  await page.getByRole('tab', { name: 'Prepare' }).click();
  await tool(page).locator('[data-fi="again"]').click();
  await tool(page).locator('.mt-pipe [data-fi="unpipe"]').click();
  await expect(tool(page).locator('.mt-pipe')).toHaveCount(0);
  await expect(tool(page).locator('.mt-tile[aria-pressed="true"]')).toContainText('Make smaller');
  await expect(act(page)).toHaveText(/Make 2 images smaller/);
  await act(page).click();
  await expect(tool(page).locator('.mt-done')).toBeVisible();
  expect(sent[1].items[0].operations.map(s => s.operationId)).toEqual(['image-optimize']);
  expect(sent[1].items[0].outputNameTemplate).toBeUndefined();
});

test('a pipeline is not run on files of another kind, and the batch stays as it was', async ({ page }) => {
  const { sent } = await start(page, { pipelines: [PIPE], selections: { sel1: [file('f1', 'photo.png', 1024), file('f2', 'paper.pdf', 2048)] }, job: () => done([]) });
  await open(page);
  await automatic(page);
  await pipeRow(page, PIPE.id).getByRole('button', { name: 'Use pipeline: Web images' }).click();
  await choose(page);
  await expect(act(page)).toHaveText(/Prepare 2 files/);
  await act(page).click();
  await expect(status(page)).toHaveText('The selected files do not all match the image pipeline.');
  await expect(tool(page).locator('.mt-sum')).toContainText('2 files');
  expect(sent).toEqual([]);
  // Choosing another kind's tab leaves the pipeline: that kind's own task is back.
  await tool(page).locator('[data-fi="kind"][data-k="pdf"]').click();
  await expect(tool(page).locator('.mt-pipe')).toHaveCount(0);
  await expect(tool(page).locator('.mt-tile[aria-pressed="true"]')).toContainText('Make smaller');
});

test('Delete removes a saved pipeline, the service\'s refusal is said in its words, and deleting the selected one clears it from Prepare', async ({ page }) => {
  const { log, state } = await start(page, { pipelines: [PIPE, { ...CROP, name: 'In use' }], deletable: id => (id === CROP.id ? 'Remove or reconfigure preset zones before deleting this pipeline.' : null) });
  await open(page);
  await automatic(page);
  await pipeRow(page, CROP.id).getByRole('button', { name: 'Delete pipeline In use' }).click();
  await expect(status(page)).toHaveText('Remove or reconfigure preset zones before deleting this pipeline.');
  await expect(status(page)).toHaveClass(/bad/);
  await expect(pipeRow(page, CROP.id)).toBeVisible();

  await pipeRow(page, PIPE.id).getByRole('button', { name: 'Use pipeline: Web images' }).click();
  await expect(tool(page).locator('.mt-pipe')).toBeVisible();
  await automatic(page);
  await pipeRow(page, PIPE.id).getByRole('button', { name: 'Delete pipeline Web images' }).click();
  await expect(status(page)).toHaveText('Pipeline deleted. Files and previous results are unchanged.');
  await expect(pipeRow(page, PIPE.id)).toHaveCount(0);
  expect(log.filter(x => x[0] === 'DELETE').map(x => x[1])).toEqual([`/api/media-pipelines/${CROP.id}`, `/api/media-pipelines/${PIPE.id}`]);
  expect(state.pipelines.map(p => p.name)).toEqual(['In use']);
  await page.getByRole('tab', { name: 'Prepare' }).click();
  await expect(tool(page).locator('.mt-pipe')).toHaveCount(0);
});

test('Save paused pipeline keeps the chosen steps without a folder, once, and the pipeline is ready on Prepare', async ({ page }) => {
  const { log } = await start(page);
  await open(page);
  await automatic(page);
  await expect(pipeCard(page)).toContainText('No saved pipelines yet.');
  await page.getByLabel('Add a step').selectOption({ label: 'Remove metadata' });
  await expect(pipeCard(page)).toContainText('from the steps chosen above: Make smaller, then Remove metadata');
  await pipeCard(page).locator('[data-fi="savepipe"]').click();
  await expect(status(page)).toHaveText('“Make smaller, then Remove metadata” saved paused. Choose files and run it when ready.');
  const posts = () => log.filter(x => x[0] === 'POST' && x[1] === '/api/media-pipelines');
  expect(posts()).toHaveLength(1);
  expect(posts()[0][2]).toMatchObject({ name: 'Make smaller, then Remove metadata', media: 'image', outputNameTemplate: null });
  expect(posts()[0][2].operations.map(s => s.operationId)).toEqual(['image-optimize', 'image-strip-metadata']);
  await expect(pipeCard(page).locator('.mt-wrow')).toHaveCount(1);
  await expect(pipeCard(page).getByRole('button', { name: 'Selected: Make smaller, then Remove metadata' })).toBeVisible();
  await pipeCard(page).locator('[data-fi="savepipe"]').click();
  await expect(status(page)).toHaveText('“Make smaller, then Remove metadata” is already saved.');
  expect(posts()).toHaveLength(1);
  expect(await buttonCount(page)).toBeLessThanOrEqual(3);
  await page.getByRole('tab', { name: 'Prepare' }).click();
  await expect(tool(page).locator('.mt-pipe')).toContainText('“Make smaller, then Remove metadata” selected');
});

test('a drop runs the pipeline pinned to it on the dropped files at once', async ({ page }) => {
  const { sent } = await start(page, { pipelines: [PIPE], triggers: { 'drop-zone': PIPE.id }, selections: { drop1: [file('d1', 'photo.png', 512)] }, job: () => done([ready('d1', 'photo.png')]) });
  await open(page);
  await drop(page, { id: 'drop1' });
  await expect(tool(page).locator('.mt-done')).toBeVisible();
  await expect(status(page)).toContainText('Results are ready');
  expect(sent).toHaveLength(1);
  expect(sent[0].items).toEqual([{ source: { kind: 'selection', selectionId: 'drop1', fileId: 'd1' }, operations: PIPE.operations, outputNameTemplate: '{name}_web.{ext}' }]);
  await automatic(page);
  await expect(tool(page).locator('[data-mt="latest"]')).toHaveText(/ · Web images · 1 of 1 files · ready\./);
});

test('a drop of another kind on the pinned pipeline keeps the batch and gives back only the dropped files', async ({ page }) => {
  const { sent, log } = await start(page, { pipelines: [PIPE], triggers: { 'drop-zone': PIPE.id }, selections: { sel1: [file('f1', 'existing.png', 512)], dropbad: [file('d1', 'wrong.pdf', 1024)] }, job: () => done([]) });
  await open(page);
  await choose(page);
  await expect(tool(page).locator('.mt-sum')).toHaveText('1 file · 512 bytes');
  await drop(page, { id: 'dropbad' });
  await expect(status(page)).toHaveText('The pinned pipeline does not match every dropped file.');
  await expect(tool(page).locator('.mt-sum')).toHaveText('1 file · 512 bytes');
  await expect(tool(page).locator('.mt-pipe')).toHaveCount(0);
  await expect(act(page)).toHaveText(/Make 1 image smaller/);
  expect(sent).toEqual([]);
  await expect.poll(() => log.filter(x => x[0] === 'DELETE').map(x => x[1])).toEqual(['/api/file-selections/dropbad']);
});

/* ── preset zones ── */
const zoneCard = page => tool(page).locator('.mt-ac', { has: page.getByRole('heading', { name: 'Preset zones' }) });
const zoneRow = (page, id) => zoneCard(page).locator(`[data-zone="${id}"]`);
const ZONE = { id: uuid(9), name: 'Web drop', pipelineId: PIPE.id, enabled: true };
const lastDrop = async page => (await calls(page, 'media_toolkit_drop_set_enabled')).at(-1);
// A zone takes a drop only where it is on screen, so the zone is brought into view first.
// (The tab draws again when its lists arrive, so the scroll is repeated until the page has settled.)
const zoneTaken = (page, id = ZONE.id) => expect(async () => { await zoneRow(page, id).locator('.mt-zdrop').scrollIntoViewIfNeeded(); expect((await lastDrop(page)).targets.map(t => t.id)).toEqual([id]); }).toPass({ timeout: 5000 });

test('a zone is bound to a saved pipeline, starts off, is enabled for the session, loads its pipeline into Prepare and is removed', async ({ page }) => {
  const { log, state } = await start(page, { pipelines: [PIPE, CROP] });
  await open(page);
  await automatic(page);
  await expect(zoneCard(page)).toContainText('No preset zones yet.');
  // Only a pipeline this Mac can run is offered.
  await expect(page.getByLabel('Pipeline for preset zone').locator('option')).toHaveText(['Choose a saved pipeline', 'Web images · IMAGE']);
  await zoneCard(page).locator('[data-fi="addzone"]').click();
  await expect(status(page)).toHaveText('Enter a zone name and choose a saved pipeline.');
  await page.getByLabel('Preset zone name').fill('Web drop');
  await page.getByLabel('Pipeline for preset zone').selectOption(PIPE.id);
  await expect(page.getByLabel('Preset zone name')).toHaveValue('Web drop'); // choosing the pipeline keeps the typed name
  await zoneCard(page).locator('[data-fi="addzone"]').click();
  await expect(status(page)).toHaveText('“Web drop” saved off. Enable it for this session when ready.');
  expect(log.filter(x => x[1] === '/api/media-preset-zones')).toEqual([['POST', '/api/media-preset-zones', { name: 'Web drop', pipelineId: PIPE.id }]]);
  const row = zoneRow(page, ZONE.id);
  await expect(row).toContainText('Web drop');
  await expect(row).toContainText('Web images · IMAGE');
  await expect(row.locator('.chip-n')).toHaveText('Off');
  await expect(row.locator('.mt-zdrop')).toHaveText('Enable this zone to drop files on it');
  await expect(page.getByLabel('Preset zone name')).toHaveValue('');
  expect((await lastDrop(page)).enabled).toBe(false);

  await row.getByRole('button', { name: 'Enable for session: Web drop' }).click();
  await expect(status(page)).toHaveText('Preset zone enabled for this session.');
  await expect(row.locator('.chip-ok')).toHaveText('Enabled · this session');
  await expect(row.locator('.mt-zdrop')).toHaveText('Drop supported files here to prepare copies automatically');
  // The shell is given the zone's drop area, and no Prepare area: on this tab only a zone takes a drop.
  // Switching a zone on does not send the page back to its top: the zone stays where it was pressed.
  expect(await page.locator('#scroll').evaluate(s => s.scrollTop)).toBeGreaterThan(0);  await zoneTaken(page);
  await expect.poll(async () => { const box = await row.locator('.mt-zdrop').boundingBox(), t = (await lastDrop(page)).targets[0];
    return !!t && Math.abs(t.x - box.x) < 2 && Math.abs(t.y - box.y) < 2 && Math.abs(t.width - box.width) < 2 && Math.abs(t.height - box.height) < 2; }).toBe(true);
  expect(await lastDrop(page)).toMatchObject({ enabled: true, x: null, y: null, width: null, height: null });
  expect(await buttonCount(page)).toBeLessThanOrEqual(3);
  expect(await noHorizontalOverflow(page)).toBe(true);

  // Prepare has no zone: its own area is the target again. Back on Automatic the zone is.
  await page.getByRole('tab', { name: 'Prepare' }).click();
  await expect.poll(async () => { const d = await lastDrop(page); return [d.enabled, d.targets.length, d.x === null]; }).toEqual([true, 0, false]);
  await automatic(page);
  await zoneTaken(page);

  await row.getByRole('button', { name: 'Turn off: Web drop' }).click();
  await expect(status(page)).toHaveText('Preset zone turned off.');
  await expect.poll(async () => (await lastDrop(page)).enabled).toBe(false);
  expect(log.filter(x => x[0] === 'PATCH').map(x => x[2])).toEqual([{ enabled: true }, { enabled: false }]);

  await row.getByRole('button', { name: 'Use preset Web drop' }).click();
  await expect(page.getByRole('tab', { name: 'Prepare' })).toHaveAttribute('aria-selected', 'true');
  await expect(status(page)).toHaveText('“Web images” loaded from preset “Web drop”. Choose files and prepare copies.');
  await expect(tool(page).locator('.mt-pipe')).toContainText('“Web images” selected');

  await automatic(page);
  await row.getByRole('button', { name: 'Remove preset zone Web drop' }).click();
  await expect(status(page)).toHaveText('Preset zone removed. Its pipeline and files are unchanged.');
  await expect(zoneCard(page)).toContainText('No preset zones yet.');
  expect(state.zones).toEqual([]);
  expect(state.pipelines).toHaveLength(2);
});

test('files dropped on a zone that is on run its pipeline at once: said on Automatic, results on Prepare', async ({ page }) => {
  let finish = false;
  const { sent } = await start(page, { pipelines: [PIPE], zones: [ZONE], selections: { drop1: [file('d1', 'photo.png', 1024)] },
    job: () => (finish ? done([ready('d1', 'photo.png')]) : { id: 'job', state: 'running', phase: 'Preparing', progress: 0, total: 1, items: [{ fileId: 'd1', name: 'photo.png', state: 'running' }] }) });
  await open(page);
  await automatic(page);
  await zoneTaken(page);
  await drop(page, { id: 'drop1', presetZoneId: ZONE.id });
  // While it runs the tab stays, the bar counts and offers Cancel, and no zone takes another drop.
  await expect(status(page)).toContainText('Preparing · 0 of 1 files');
  await expect(page.getByRole('tab', { name: 'Automatic' })).toHaveAttribute('aria-selected', 'true');
  await expect(page.locator('#abar .btn:visible')).toHaveText(['Cancel']);
  await expect.poll(async () => (await lastDrop(page)).enabled).toBe(false);
  expect(await buttonCount(page)).toBeLessThanOrEqual(3);
  finish = true;
  await expect(status(page)).toHaveText('✓ 1 image prepared. Results are ready.');
  expect(sent).toHaveLength(1);
  expect(sent[0].items).toEqual([{ source: { kind: 'selection', selectionId: 'drop1', fileId: 'd1' }, operations: PIPE.operations, outputNameTemplate: '{name}_web.{ext}' }]);
  await expect(tool(page).locator('[data-mt="latest"]')).toHaveText(/ · Web images · 1 of 1 files · ready\. Detailed results are shown in Prepare\.$/);
  await zoneTaken(page);
  await page.getByRole('tab', { name: 'Prepare' }).click();
  await expect(tool(page).locator('.mt-done h2')).toHaveText('1 image prepared');
  await expect(act(page)).toHaveText(/Download image/);
});

test('a drop of another kind on a zone keeps the batch and gives back only the dropped files; a zone that is off takes nothing', async ({ page }) => {
  const OFF = { ...ZONE, id: uuid(8), name: 'Off zone', enabled: false };
  const { sent, log } = await start(page, { pipelines: [PIPE], zones: [ZONE, OFF], selections: { sel1: [file('f1', 'existing.png', 512)], dropbad: [file('d1', 'wrong.pdf', 1024)], dropoff: [file('d2', 'photo.png', 1024)] }, job: () => done([]) });
  await open(page);
  await choose(page);
  await expect(tool(page).locator('.mt-sum')).toHaveText('1 file · 512 bytes');
  await automatic(page);
  await expect(zoneRow(page, OFF.id).locator('.mt-zdrop')).not.toHaveClass(/\bon\b/);
  await zoneTaken(page);
  await drop(page, { id: 'dropbad', presetZoneId: ZONE.id });
  await expect(status(page)).toHaveText('The pinned pipeline does not match every dropped file.');
  await expect(status(page)).toHaveClass(/bad/);
  await drop(page, { id: 'dropoff', presetZoneId: OFF.id });
  await expect(status(page)).toHaveText('That preset zone is off or unavailable. Enable it and drop the file again.');
  expect(sent).toEqual([]);
  await expect.poll(() => log.filter(x => x[0] === 'DELETE').map(x => x[1])).toEqual(['/api/file-selections/dropbad', '/api/file-selections/dropoff']);
  await page.getByRole('tab', { name: 'Prepare' }).click();
  await expect(tool(page).locator('.mt-sum')).toHaveText('1 file · 512 bytes');
  await expect(tool(page).locator('.mt-pipe')).toHaveCount(0);
  await expect(act(page)).toHaveText(/Make 1 image smaller/);
});

test('a hostile zone or pipeline name is shown as text', async ({ page }) => {
  const evil = '"><img src=x onerror="window.__pwned=1">';
  const { problems } = await start(page, { pipelines: [{ ...PIPE, name: evil, outputNameTemplate: evil }], zones: [{ ...ZONE, name: evil }] });
  await open(page);
  await automatic(page);
  await expect(zoneRow(page, ZONE.id).locator('.fn b')).toHaveText(evil);
  await expect(pipeRow(page, PIPE.id).locator('.fn b')).toHaveText(evil);
  await pipeRow(page, PIPE.id).locator('[data-fi="usepipe"]').click();
  await expect(tool(page).locator('.mt-pipe b')).toHaveText(`“${evil}” selected`);
  expect(await tool(page).locator('img[src="x"]').count()).toBe(0);
  expect(await page.evaluate(() => window.__pwned)).toBeUndefined();
  expect(problems).toEqual([]);
});

/* ── "Latest outcome" ── */
test('Automatic says what the last job did: nothing yet, then the time, the task, the count and how it ended', async ({ page }) => {
  await start(page, { selections: { sel1: [file('f1', 'photo.png', 1024), file('f2', 'second.png', 2048)] },
    job: () => done([ready('f1', 'photo.png'), { fileId: 'f2', name: 'second.png', state: 'failed', artifactId: null, outputName: null, inputBytes: 2048, outputBytes: null, attributes: {}, errorCode: 'MEDIA_FAILED' }], 'partial') });
  await open(page);
  await automatic(page);
  const latest = tool(page).locator('.mt-ac', { has: page.getByRole('heading', { name: 'Latest outcome' }) });
  await expect(latest.locator('[data-mt="latest"]')).toHaveText('No preparation run in this session yet. Results appear after you prepare files.');
  await page.getByRole('tab', { name: 'Prepare' }).click();
  await choose(page);
  await act(page).click();
  await expect(tool(page).locator('.mt-done')).toBeVisible();
  await automatic(page);
  await expect(latest.locator('[data-mt="latest"]')).toHaveText(/^\d{1,2}[:.]\d{2}( [AP]M)? · Optimize image · 1 of 2 files · partial\. Detailed results are shown in Prepare\.$/);
  expect(await buttonCount(page)).toBeLessThanOrEqual(3);
  expect(await noHorizontalOverflow(page)).toBe(true);
});

test('on a Mac the drop target is sent in points, whatever the display scale', async ({ page }) => {
  await start(page, { before: () => { Object.defineProperty(window, 'devicePixelRatio', { get: () => 2 }); } });
  await open(page);
  await expect.poll(async () => (await calls(page, 'media_toolkit_drop_set_enabled')).at(-1)?.enabled).toBe(true);
  const box = await tool(page).locator('.mt').boundingBox(), sent = (await calls(page, 'media_toolkit_drop_set_enabled')).at(-1);
  expect(sent.x).toBeCloseTo(box.x, 0); expect(sent.width).toBeCloseTo(box.width, 0); expect(sent.height).toBeCloseTo(box.height, 0);
});
