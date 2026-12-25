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
