import { goTool } from './go-tool.mjs';
import { expect, test } from '@playwright/test';
import { buttonCount, openApp, rec, serveCatalogue } from './catalogue-real.mjs';

// The Media Toolkit behaviours of 1.0.190 that the redesigned window had lost and that were put back on 2026-12-25
// (owner decision; ledger: docs/parity/test-migration/browser-media-audio-dictation.md › Gaps 1 to 4). Each test brings
// back what the parked browser spec asserted (legacy/ui-tests/media-preview.spec.mjs, media-toolkit.spec.mjs), on the
// shipped page with a stubbed shell and a stubbed media service.
const TOOLS = [rec('media_toolkit', 'Media Toolkit', 'Video & audio')];
const op = (id, formats, extra = {}) => ({ id, label: id, available: true, formats, reason: null, ...extra });
const CAPS = { version: 1, maxInputBytes: 67108864, maxBatchItems: 30, media: [
  { id: 'image', label: 'Images', operations: [op('image-optimize', ['jpeg', 'webp'], { label: 'Optimize image' }), op('image-fit-size', ['jpeg', 'webp', 'png'])] },
  { id: 'video', label: 'Video', operations: [op('video-optimize', ['m4v', 'mov'])] },
  { id: 'pdf', label: 'PDF', operations: [op('pdf-lossless-compress', ['pdf'])] },
  { id: 'audio', label: 'Audio', operations: [op('audio-optimize', ['m4a', 'wav', 'flac', 'mp3'])] },
] };
const file = (id, name, size) => ({ id, name, size_bytes: size });
// A 1 × 1 transparent PNG.
const PIXEL = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';

// selections: id → files. preview(file id, query) answers a preview. job(body, submission number) answers a job's
// status. artifacts: id → Buffer or a status. link(body) answers a link check. staged: what the Screenshot Editor hands over.
async function start(page, { selections = {}, preview = null, job = null, artifacts = {}, link = null } = {}) {
  await page.addInitScript(() => {
    Object.assign(window, { __calls: [], __listeners: {} });
    window.__TAURI__ = {
      core: { invoke: async (cmd, args) => {
        // window.__cancelSave: the person closes the next save panel without saving.
        if (cmd === 'result_save' && window.__cancelSave) { window.__cancelSave = false; return null; }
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
  const sent = [], previews = [];
  for (const [path, json] of [['media-pipelines', []], ['media-pipeline-triggers', {}], ['media-folder-watches', []], ['media-operation-defaults', {}]]) await page.route(`**/api/${path}`, route => route.fulfill({ json }));
  await page.route('**/api/media-capabilities', route => route.fulfill({ json: CAPS }));
  await page.route('**/api/file-selections/**', route => {
    const req = route.request(), id = new URL(req.url()).pathname.split('/')[3];
    return req.method() === 'DELETE' ? route.fulfill({ status: 204 }) : route.fulfill({ json: { id, files: selections[id] || [], offset: 0, hasMore: false } });
  });
  await page.route('**/api/media-previews/**', route => {
    const url = new URL(route.request().url()), id = url.pathname.split('/').at(-1);
    previews.push(`${id}?${url.searchParams.toString()}`);
    const answer = preview ? preview(id, url.searchParams) : { status: 415 };
    return answer.status ? route.fulfill({ status: answer.status, json: { detail: 'No preview is available for this file type.' } }) : route.fulfill({ json: answer });
  });
  let jobs = 0, polls = 0;
  await page.route('**/api/media-jobs**', route => {
    const req = route.request(), path = new URL(req.url()).pathname;
    if (req.method() === 'POST' && path === '/api/media-jobs') { jobs += 1; polls = 0; sent.push(req.postDataJSON()); return route.fulfill({ status: 202, json: { id: `job${jobs}` } }); }
    polls += 1;
    return route.fulfill({ json: job(sent.at(-1), jobs, polls) });
  });
  await page.route('**/api/media-artifacts/**', route => {
    const a = artifacts[new URL(route.request().url()).pathname.split('/').at(-1)];
    return typeof a === 'number' ? route.fulfill({ status: a, contentType: 'text/plain', body: 'not an artifact' }) : route.fulfill({ status: 200, contentType: 'application/octet-stream', body: a || Buffer.from('bytes') });
  });
  await page.route('**/api/media-import-previews', route => route.fulfill(link(route.request().postDataJSON())));
  await page.route('**/api/media-image-stagings/**', route => route.fulfill({ status: 204 }));
  const problems = await openApp(page);
  return { sent, previews, problems };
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

/* ── Gap 1: what a preview learned about a file, a PDF's pages, and the viewer ── */
const image = (width, height) => ({ kind: 'image', width, height, contentType: 'image/png', dataBase64: PIXEL });
const VIDEO = { kind: 'video', width: 1920, height: 1080, durationSeconds: 84.4, contentType: 'image/png', dataBase64: PIXEL };
const pdfPage = query => ({ kind: 'pdf', width: 595, height: 842, contentType: 'image/png', dataBase64: PIXEL, pageCount: 3, page: Number(query.get('page')) || 1 });
const viewer = page => page.getByRole('dialog', { name: 'Preview viewer' });

test('each file says what its preview learned: pixel size, length, pages, "password protected" or that there is no preview', async ({ page }) => {
  const preview = (id, query) => ({
    heic: image(4032, 3024), png: image(1920, 1080), jxl: { status: 415 }, mp4: VIDEO,
    m4a: { kind: 'audio', durationSeconds: 728.2, peaks: [10, 60, 100, 40, 80, 20] }, pdf: pdfPage(query), locked: { kind: 'pdf', locked: true },
  }[id]);
  const files = [file('heic', 'IMG_7469.HEIC', 2400000), file('png', 'beach.png', 830000), file('jxl', 'scan.jxl', 1100000), file('mp4', 'holiday.mp4', 50500000),
    file('m4a', 'interview.m4a', 6700000), file('pdf', 'invoice.pdf', 1150000), file('locked', 'secret.pdf', 90000)];
  const { previews, problems } = await start(page, { selections: { sel1: files }, preview });
  await open(page);
  await choose(page);
  // Under each picture of the kind on screen.
  const looks = tool(page).locator('.mt-looks figure');
  await expect(looks.nth(0).locator('figcaption')).toHaveText('IMG_7469.HEIC2.4 MB · 4032 × 3024 px');
  await expect(looks.nth(1).locator('figcaption')).toHaveText('beach.png830.0 KB · 1920 × 1080 px');
  await expect(looks.nth(2).locator('figcaption')).toHaveText('scan.jxl1.1 MB · preview unavailable');
  await expect(looks.nth(2).locator('.ftype')).toHaveText(/jxl/i);
  await expect(tool(page).locator('.mt-looks img')).toHaveCount(2);
  await expect(tool(page).locator('.mt-note')).toHaveText('Preview only; the original is not changed');
  // In the file list, for every file of the batch, whatever kind is on screen.
  await tool(page).locator('.mt-strip [data-fi="panel"]').click();
  const row = name => tool(page).locator('.mt-panel .mt-frow', { hasText: name }).locator('.fn span');
  await expect(row('IMG_7469.HEIC')).toHaveText('2.4 MB · 4032 × 3024 px');
  await expect(row('scan.jxl')).toHaveText('1.1 MB · preview unavailable');
  await expect(row('holiday.mp4')).toHaveText('50.5 MB · 1920 × 1080 · 1:24');
  await expect(row('interview.m4a')).toHaveText('6.7 MB · 12:08');
  await expect(row('invoice.pdf')).toHaveText('1.1 MB · 3 pages');
  await expect(row('secret.pdf')).toHaveText('90.0 KB · password protected');
  await tool(page).locator('.mt-panel p [data-fi="panel"]').click();
  // A locked PDF says so on its tile before any job is run.
  await tool(page).locator('[data-fi="kind"][data-k="pdf"]').click();
  await expect(looks.nth(1).locator('.ftype')).toHaveText('LOCKED');
  await expect(looks.nth(1).locator('figcaption')).toHaveText('secret.pdf90.0 KB · password protected');
  await tool(page).locator('[data-fi="kind"][data-k="video"]').click();
  await expect(looks.nth(0).locator('figcaption')).toHaveText('holiday.mp450.5 MB · 1920 × 1080 · 1:24');
  await tool(page).locator('[data-fi="kind"][data-k="audio"]').click();
  await expect(looks.nth(0).locator('figcaption')).toHaveText('interview.m4a6.7 MB · 12:08');
  await expect(looks.nth(0).locator('.mt-peaks i')).toHaveCount(6);
  // Each file was asked for once, however often the page was drawn again.
  expect(previews.slice().sort()).toEqual(['heic?size=640', 'jxl?size=640', 'locked?size=640', 'm4a?size=640', 'mp4?size=640', 'pdf?size=640', 'png?size=640']);
  expect(await buttonCount(page)).toBe(1);
  expect(problems).toEqual([]);
});

test('a PDF steps through its pages in place, and each page is asked for once', async ({ page }) => {
  const { previews } = await start(page, { selections: { sel1: [file('pdf', 'invoice.pdf', 1150000), file('one', 'single.pdf', 2000)] },
    preview: (id, query) => id === 'one' ? { ...pdfPage(query), pageCount: 1 } : pdfPage(query) });
  await open(page);
  await choose(page);
  const fig = tool(page).locator('.mt-looks figure').nth(0), pager = fig.locator('.mt-pager');
  await expect(pager).toContainText('1 / 3');
  await expect(pager.getByRole('button', { name: 'Previous page' })).toHaveAttribute('aria-disabled', 'true');
  await pager.getByRole('button', { name: 'Next page' }).click();
  await expect(pager).toContainText('2 / 3');
  await expect(fig.locator('img')).toHaveCount(1);
  await pager.getByRole('button', { name: 'Next page' }).click();
  await expect(pager).toContainText('3 / 3');
  await expect(pager.getByRole('button', { name: 'Next page' })).toHaveAttribute('aria-disabled', 'true');
  await pager.getByRole('button', { name: 'Previous page' }).click();
  await expect(pager).toContainText('2 / 3');
  // A one-page PDF has no stepper.
  await expect(tool(page).locator('.mt-looks figure').nth(1).locator('.mt-pager')).toHaveCount(0);
  expect(previews.filter(x => x.startsWith('pdf?')).sort()).toEqual(['pdf?size=640', 'pdf?size=640&page=2', 'pdf?size=640&page=3']);
  // The steppers are in-text links: the page keeps its one button.
  expect(await buttonCount(page)).toBe(1);
});

test('the viewer opens with Return, zooms, steps through the files, pages a PDF, moves a video frame, fills the window and gives focus back', async ({ page }) => {
  const { previews, problems } = await start(page, { selections: { sel1: [file('png', 'beach.png', 830000), file('pdf', 'invoice.pdf', 1150000), file('mp4', 'holiday.mp4', 50500000)] },
    preview: (id, query) => id === 'mp4' ? VIDEO : id === 'pdf' ? pdfPage(query) : image(4032, 3024) });
  await open(page);
  await choose(page);
  const opener = tool(page).getByRole('button', { name: 'Expand preview of beach.png' });
  await opener.focus();
  await page.keyboard.press('Enter');
  const v = viewer(page);
  await expect(v).toBeVisible();
  await expect(v.locator('h2')).toHaveText('beach.png');
  await expect(v.locator('.sub')).toHaveText('4032 × 3024 px · 1 of 3');
  expect(previews).toContain('png?size=2048');
  await expect(v.getByText('Reduced copy of the original (up to 2048 px).')).toBeVisible();
  await expect(v.getByRole('img', { name: 'Preview of beach.png' })).toBeVisible();
  // One button (Close); everything else in the viewer is an in-text control.
  expect(await buttonCount(page)).toBe(1);

  // Zoom: 100% is the actual pixels of the copy, + and − change it, 0 fits it to the viewer again.
  const level = v.locator('[data-mv="level"]');
  await v.getByRole('button', { name: 'Actual size (100%)' }).click();
  await expect(level).toHaveText('100%');
  await v.getByRole('button', { name: 'Zoom in' }).click();
  await expect(level).toHaveText('125%');
  await page.keyboard.press('-');
  await expect(level).toHaveText('100%');
  await page.keyboard.press('0');
  await expect(level).toHaveText('800%'); // a 1 × 1 picture fits at the largest scale
  await v.getByRole('button', { name: 'Zoom out' }).click();
  await expect(level).toHaveText('640%');
  await v.getByRole('button', { name: 'Fit to window' }).click();
  await expect(level).toHaveText('800%');

  // Files: the arrows step through them, round and round; a PDF has page controls and no frame slider.
  await page.keyboard.press('ArrowRight');
  await expect(v.locator('h2')).toHaveText('invoice.pdf');
  await expect(v.locator('.sub')).toHaveText('3 pages · 2 of 3');
  await expect(v.getByLabel('Frame position')).toBeHidden();
  await v.getByRole('button', { name: 'Next page' }).click();
  await expect(v.getByText('2 / 3')).toBeVisible();
  await page.keyboard.press('PageDown');
  await expect(v.getByText('3 / 3')).toBeVisible();
  expect(previews).toContain('pdf?size=2048&page=3');
  await page.keyboard.press('PageDown');
  await expect(v.getByText('3 / 3')).toBeVisible();
  await page.keyboard.press('PageUp');
  await expect(v.getByText('2 / 3')).toBeVisible();
  await expect(v.getByRole('button', { name: 'Zoom in' })).toBeVisible();

  // A video has a frame slider instead of zoom, and asks for the chosen position.
  await page.keyboard.press('ArrowRight');
  await expect(v.locator('h2')).toHaveText('holiday.mp4');
  await expect(v.locator('.sub')).toHaveText('1920 × 1080 · 1:24 · 3 of 3');
  await expect(v.getByRole('button', { name: 'Zoom in' })).toBeHidden();
  await expect(v.getByText('A still frame; drag the slider to choose another. Video is not played.')).toBeVisible();
  await v.getByLabel('Frame position').fill('60');
  await expect.poll(() => previews.includes('mp4?size=2048&position=60')).toBe(true);
  await page.keyboard.press('ArrowRight');
  await expect(v.locator('h2')).toHaveText('beach.png');
  await page.keyboard.press('ArrowLeft');
  await expect(v.locator('h2')).toHaveText('holiday.mp4');
  await page.keyboard.press('ArrowLeft');
  await expect(v.locator('h2')).toHaveText('invoice.pdf');

  // Full screen fills the window; Escape leaves it first and closes the viewer second; focus goes back to the picture.
  const width = () => page.locator('#sheet').evaluate(s => s.getBoundingClientRect().width);
  const before = await width();
  await v.getByRole('button', { name: 'Full screen' }).click();
  await expect(v.getByRole('button', { name: 'Exit full screen' })).toBeVisible();
  await expect.poll(async () => (await width()) >= (await page.evaluate(() => document.querySelector('#win').getBoundingClientRect().width)) - 1).toBe(true);
  await page.keyboard.press('Escape');
  await expect(v.getByRole('button', { name: 'Full screen' })).toBeVisible();
  await expect.poll(width).toBe(before);
  await expect(v).toBeVisible();
  await page.keyboard.press('f');
  await expect(v.getByRole('button', { name: 'Exit full screen' })).toBeVisible();
  await page.keyboard.press('f');
  await expect(v.getByRole('button', { name: 'Full screen' })).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.locator('#sheet')).not.toHaveClass(/\bon\b/);
  await expect(opener).toBeFocused();
  // The dialog's name is the viewer's only: the next dialog is not called "Preview viewer".
  await expect(page.locator('#sheet')).not.toHaveAttribute('aria-label', 'Preview viewer');
  expect(problems).toEqual([]);
});

test('a double-click on a picture opens the viewer, a drag moves the zoomed picture, and a click outside closes it', async ({ page }) => {
  await start(page, { selections: { sel1: [file('heic', 'IMG_7469.HEIC', 2400000), file('png', 'beach.png', 830000), file('jxl', 'scan.jxl', 1100000)] },
    preview: id => id === 'jxl' ? { status: 415 } : image(800, 600) });
  await open(page);
  await choose(page);
  await expect(tool(page).locator('.mt-looks img')).toHaveCount(2);
  // A file with no preview is not a way into the viewer, and the viewer steps only through the files that have one.
  await expect(tool(page).locator('.mt-looks figure').nth(2).getByRole('button')).toHaveCount(0);
  await tool(page).locator('.mt-looks figure').nth(2).locator('.mt-look').dblclick();
  await expect(page.locator('#sheet')).not.toHaveClass(/\bon\b/);
  await tool(page).locator('.mt-looks figure').nth(1).locator('.mt-look').dblclick();
  const v = viewer(page);
  await expect(v.locator('h2')).toHaveText('beach.png');
  await expect(v.locator('.sub')).toHaveText('800 × 600 px · 2 of 2');
  // Double-click in the viewer toggles Fit and 100%; a drag moves the picture.
  const stage = v.locator('[data-mv="stage"]'), level = v.locator('[data-mv="level"]'), picture = v.getByRole('img', { name: 'Preview of beach.png' });
  await expect(level).toHaveText('800%');
  await stage.dblclick({ position: { x: 40, y: 40 } });
  await expect(level).toHaveText('100%');
  await v.getByRole('button', { name: 'Actual size (100%)' }).click();
  const box = await stage.boundingBox(), at = await picture.boundingBox();
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width / 2 + 60, box.y + box.height / 2 + 30, { steps: 4 });
  await page.mouse.up();
  const moved = await picture.boundingBox();
  expect(Math.round(moved.x - at.x)).toBe(60);
  expect(Math.round(moved.y - at.y)).toBe(30);
  await page.mouse.click(4, 4);
  await expect(page.locator('#sheet')).not.toHaveClass(/\bon\b/);
});

/* ── Gap 2: the fields and the Advanced settings box say the same thing, and that is what the job gets ── */
test('the settings fields and the JSON box follow each other, a box that is not JSON stops the action, and the job gets what is on screen', async ({ page }) => {
  const { sent, problems } = await start(page, { selections: { sel1: [file('f1', 'photo.png', 1024)] }, job: () => done([ready('f1', 'photo.png', 'a1')]) });
  await open(page);
  await choose(page);
  const box = tool(page).getByLabel('Operation settings as JSON'), json = async () => JSON.parse(await box.inputValue());
  const quality = tool(page).locator('[data-fk="o:quality"]');
  await tool(page).locator('details.mt-adv summary').click();
  expect(await json()).toEqual({ quality: 82, preserveMetadata: false });
  // A field, typed or switched, is in the box at once.
  await quality.fill('71');
  await expect.poll(async () => (await json()).quality).toBe(71);
  await expect(quality).toBeFocused();
  await tool(page).locator('[data-fk="o:preserveMetadata"]').click();
  await expect.poll(async () => (await json()).preserveMetadata).toBe(true);
  await expect(tool(page).locator('details.mt-adv')).toHaveJSProperty('open', true);
  // The box, edited, is in the fields at once, and the typing is not interrupted.
  await box.fill('{"quality": 64, "preserveMetadata": false}');
  await expect(quality).toHaveValue('64');
  await expect(tool(page).locator('[data-fk="o:preserveMetadata"]')).toHaveAttribute('aria-checked', 'false');
  await expect(box).toBeFocused();
  await expect(box).toHaveValue('{"quality": 64, "preserveMetadata": false}');
  // A value the task does not take is said, in the fields' own words, and stops the action.
  await box.fill('{"quality": 640, "preserveMetadata": false}');
  await expect(tool(page).locator('.errline > span').first()).toHaveText('Quality must be between 1 and 100.');
  await expect(act(page)).toBeDisabled();
  // A box that is not a JSON object: said, the fields give way to it, and nothing can be sent.
  for (const text of ['{"quality": 64,', '[1, 2]', '']) {
    await box.fill(text);
    await expect(tool(page).locator('.errline > span').first()).toHaveText('Operation settings must be a valid JSON object.');
    await expect(quality).toHaveCount(0);
    await expect(act(page)).toBeDisabled();
    await expect(status(page)).toHaveText('Operation settings must be a valid JSON object.');
    await expect(box).toHaveValue(text);
  }
  await page.keyboard.press('Meta+Enter');
  expect(sent).toEqual([]);
  // Put right, the fields come back and the job gets exactly what both show.
  await box.fill('{"quality": 55, "preserveMetadata": true}');
  await expect(quality).toHaveValue('55');
  await expect(tool(page).locator('.errline')).toHaveCount(0);
  await expect(act(page)).toBeEnabled();
  await quality.fill('56');
  await expect.poll(async () => (await json()).quality).toBe(56);
  expect(await buttonCount(page)).toBe(1);
  await act(page).click();
  await expect(tool(page).locator('.mt-done h2')).toHaveText('1 image compressed');
  expect(sent).toEqual([{ items: [{ source: { kind: 'selection', selectionId: 'sel1', fileId: 'f1' }, operations: [{ operationId: 'image-optimize', options: { quality: 56, preserveMetadata: true } }] }] }]);
  expect(problems).toEqual([]);
});

test('a size typed in MB is bytes in the box, and choosing another task leaves a broken box behind', async ({ page }) => {
  await start(page, { selections: { sel1: [file('f1', 'photo.png', 1024)] } });
  await open(page);
  await choose(page);
  const box = tool(page).getByLabel('Operation settings as JSON'), json = async () => JSON.parse(await box.inputValue());
  await tool(page).locator('.mt-tile[data-t="image-fit-size"]').click();
  await tool(page).locator('details.mt-adv summary').click();
  const target = tool(page).locator('[data-fk="o:targetBytes"]');
  await target.fill('5.25');
  await expect.poll(async () => (await json()).targetBytes).toBe(5250000);
  await target.fill('0.000001');
  await expect.poll(async () => (await json()).targetBytes).toBe(1);
  await box.fill('not json');
  await expect(act(page)).toBeDisabled();
  await tool(page).locator('.mt-tile[data-t="image-optimize"]').click();
  await expect(tool(page).locator('.errline')).toHaveCount(0);
  expect(await json()).toEqual({ quality: 82, preserveMetadata: false });
  await expect(act(page)).toBeEnabled();
});

/* ── Gap 3: the bar's Download is for the copies not saved yet, never "Show in Finder" for one already saved ── */
test('after an expired copy is retried from the bar, the bar offers Download image and saves the fresh copy', async ({ page }) => {
  const first = Buffer.from('RIFF0000WEBPfirst-image-bytes'), fresh = Buffer.from('RIFF0000WEBPfresh-second-image-bytes');
  const job = (body, n) => n === 1 ? done([ready('f1', 'first.png', 'a1'), ready('f2', 'second.png', 'gone')]) : done([ready('f2', 'second.png', 'a3')]);
  const { sent, problems } = await start(page, { selections: { sel1: [file('f1', 'first.png', 1024), file('f2', 'second.png', 2048)] }, job, artifacts: { a1: first, gone: 404, a3: fresh } });
  await open(page);
  await choose(page);
  await act(page).click();
  await expect(act(page)).toHaveText(/Download 2 images/);
  await act(page).click();
  await expect(status(page)).toHaveText('1 of 2 copies saved. second_prepared.webp is no longer available.');
  expect(await barButtons(page)).toEqual(['Retry second.png']);
  await act(page).click();
  await expect(tool(page).locator('.mt-done')).not.toContainText('Needs a new copy');
  expect(sent).toHaveLength(2);
  expect(sent[1].items.map(x => x.source.fileId)).toEqual(['f2']);
  // The one button is the download of the fresh copy.
  expect(await barButtons(page)).toEqual(['Download image']);
  await expect(page.locator('#win')).not.toHaveClass(/is-saved/);
  expect(await buttonCount(page)).toBe(1);
  await act(page).click();
  await expect.poll(async () => (await saves(page)).length).toBe(2);
  expect(await saves(page)).toEqual([{ name: 'first_prepared.webp', bytes: first.toString('base64') }, { name: 'second_prepared.webp', bytes: fresh.toString('base64') }]);
  expect(await page.evaluate(() => window.__calls.filter(x => x.command === 'result_reveal').length)).toBe(0);
  await expect(tool(page).locator('.mt-done .chip-ok')).toHaveText(['Saved', 'Saved']);
  // Everything saved: no button is left, and the saved copy is shown from the status line's own link.
  await expect(status(page)).toContainText('Saved second_prepared.webp.');
  expect(await barButtons(page)).toEqual([]);
  await status(page).locator('[data-fi="reveal"]').click();
  await expect.poll(() => page.evaluate(() => window.__calls.filter(x => x.command === 'result_reveal').length)).toBe(1);
  expect(problems).toEqual([]);
});

test('a save panel closed halfway leaves Download for the copy that is not saved yet', async ({ page }) => {
  const first = Buffer.from('first-bytes'), second = Buffer.from('second-bytes');
  await start(page, { selections: { sel1: [file('f1', 'first.png', 1024), file('f2', 'second.png', 2048)] }, job: () => done([ready('f1', 'first.png', 'a1'), ready('f2', 'second.png', 'a2')]), artifacts: { a1: first, a2: second } });
  await open(page);
  await choose(page);
  await act(page).click();
  await expect(act(page)).toHaveText(/Download 2 images/);
  // The first copy is saved; the panel for the second is closed without saving.
  await page.evaluate(() => { const invoke = window.__TAURI__.core.invoke; let n = 0; window.__TAURI__.core.invoke = (cmd, args) => { if (cmd === 'result_save' && ++n === 2) window.__cancelSave = true; return invoke(cmd, args); }; });
  await act(page).click();
  await expect(status(page)).toHaveText('Save cancelled for second_prepared.webp. No copy was saved.');
  expect(await barButtons(page)).toEqual(['Download image']);
  await act(page).click();
  await expect.poll(async () => (await saves(page)).length).toBe(2);
  expect((await saves(page))[1]).toEqual({ name: 'second_prepared.webp', bytes: second.toString('base64') });
  await expect(tool(page).locator('.mt-done .chip-ok')).toHaveText(['Saved', 'Saved']);
});

/* ── Gap 4: a job that had only a link, or only the Screenshot Editor's edited copy, shows its progress and its result ── */
const LINK = { importId: 'imp1', host: 'example.org', contentType: 'image/webp', sizeBytes: 2000000, expiresInSeconds: 300 };
const linked = (extra = {}) => ({ fileId: null, name: 'photo.webp', state: 'ready', artifactId: 'a1', outputName: 'photo_prepared.webp', inputBytes: 2000000, outputBytes: 1000000, attributes: {}, errorCode: null, ...extra });
const useLink = async page => {
  // "Or use a link" stays open once it was opened.
  if (!await tool(page).getByLabel('Public HTTPS media link').isVisible()) await tool(page).locator('details.mt-link summary').click();
  await tool(page).getByLabel('Public HTTPS media link').fill('https://example.org/photo.webp');
  await tool(page).locator('[data-fi="check"]').click();
  await expect(tool(page).locator('.mt-sum')).toHaveText('1 file · 2.0 MB · link from example.org, fetched when you prepare');
};

test('a job with only a link shows its progress while it runs and its result card when it ends', async ({ page }) => {
  const running = { id: 'job', state: 'running', phase: 'Preparing', progress: 0, total: 1, items: [{ fileId: null, name: 'photo.webp', state: 'running' }] };
  let hold = true;
  const { sent, problems } = await start(page, { link: () => ({ json: LINK }), job: () => hold ? running : done([linked()]), artifacts: { a1: Buffer.from('fresh') } });
  await open(page);
  await useLink(page);
  await act(page).click();
  // Running: the work card and the file's own row, not the empty drop zone.
  await expect(tool(page).locator('.wk .wk-t')).toHaveText('Preparing');
  await expect(tool(page).locator('.wk [role="progressbar"]')).toHaveAttribute('aria-label', 'Preparing');
  await expect(tool(page).locator('.rlist .li')).toHaveText('photo.webpWorking…');
  await expect(tool(page).locator('.drop')).toHaveCount(0);
  await expect(tool(page).locator('.mt-sum')).toHaveText('1 file · link from example.org');
  expect(await barButtons(page)).toEqual(['Cancel']);
  hold = false;
  // Done: the result card, with the size comparison, where a job with files shows it.
  await expect(tool(page).locator('.mt-done h2')).toHaveText('1 image compressed');
  await expect(tool(page).locator('.mt-done .li')).toContainText('photo_prepared.webp');
  await expect(tool(page).locator('.mt-done .li')).toContainText('2.0 MB → 1.0 MB · 50% smaller');
  await expect(tool(page).locator('.mt-done')).toContainText('Your original is unchanged.');
  await expect(tool(page).locator('.drop')).toHaveCount(0);
  await expect(status(page)).toHaveText('✓ 1 image compressed. Results are ready.');
  expect(await barButtons(page)).toEqual(['Download image']);
  expect(await buttonCount(page)).toBe(1);
  // Nothing is left to run again (the link was for one job), so the card offers only a fresh start.
  await expect(tool(page).locator('.mt-done [data-fi="again"]')).toHaveCount(0);
  await act(page).click();
  await expect.poll(async () => (await saves(page)).length).toBe(1);
  expect(await saves(page)).toEqual([{ name: 'photo_prepared.webp', bytes: Buffer.from('fresh').toString('base64') }]);
  await tool(page).locator('.mt-done [data-fi="more"]').click();
  await expect(tool(page).locator('.drop')).toBeVisible();
  await expect(tool(page).locator('.mt-done')).toHaveCount(0);
  expect(sent).toHaveLength(1);
  expect(problems).toEqual([]);
});

test('a link job that fails says why under "Review each file result below", and an unmet size target is said', async ({ page }) => {
  const failed = { fileId: null, name: 'photo.webp', state: 'failed', errorCode: 'import_rejected' };
  const job = (body, n) => n === 1 ? done([failed], 'failed') : done([linked({ attributes: { target_bytes: 512, target_met: false, quality: 30 } })]);
  await start(page, { link: () => ({ json: LINK }), job });
  await open(page);
  await useLink(page);
  await act(page).click();
  await expect(status(page)).toHaveText('Job failed. Review each file result below.');
  await expect(tool(page).locator('.mt-done .li')).toHaveText('photo.webpThe link didn’t return a supported file.');
  await expect(tool(page).locator('.mt-done [data-fi="retry"]')).toHaveCount(0);
  expect(await barButtons(page)).toEqual([]);
  await expect(tool(page).locator('.mt-done [data-fi="more"]')).toHaveText('Prepare more images');
  // Add or remove still leads to the files and the link field.
  await tool(page).locator('.mt-strip [data-fi="panel"]').click();
  await expect(tool(page).locator('.mt-panel a[data-fi="add"]')).toHaveText('Add files…');
  await tool(page).locator('.mt-panel p [data-fi="panel"]').click();
  await tool(page).locator('.mt-done [data-fi="more"]').click();
  await useLink(page);
  await tool(page).locator('.mt-tile[data-t="image-fit-size"]').click();
  await act(page).click();
  await expect(tool(page).locator('.mt-done .li')).toContainText('target not met');
});

test('a job with only the Screenshot Editor\'s edited copy shows its result card', async ({ page }) => {
  const item = { fileId: null, name: 'Screenshot.png', state: 'ready', artifactId: 'a1', outputName: 'Screenshot_prepared.webp', inputBytes: 2600000, outputBytes: 650000, attributes: {}, errorCode: null };
  const { sent } = await start(page, { job: () => done([item]) });
  await open(page);
  expect(await page.evaluate(() => window.officekitMediaToolkit.addStagedImage({ stagingId: '11111111-1111-4111-8111-111111111111', filename: 'Screenshot.png', sizeBytes: 2600000, expiresInSeconds: 300 }))).toBe(true);
  await expect(tool(page).locator('.mt-sum')).toHaveText('1 file · 2.6 MB · Screenshot.png · edited copy · expires in 300 seconds');
  await act(page).click();
  await expect(tool(page).locator('.mt-done h2')).toHaveText('1 image compressed');
  await expect(tool(page).locator('.mt-done .li')).toContainText('2.6 MB → 650.0 KB · 75% smaller');
  await expect(tool(page).locator('.mt-sum')).toHaveText('1 file · Screenshot.png · edited copy');
  await expect(tool(page).locator('.drop')).toHaveCount(0);
  expect(await barButtons(page)).toEqual(['Download image']);
  expect(sent[0].items.map(x => x.source)).toEqual([{ kind: 'staged-image', stagingId: '11111111-1111-4111-8111-111111111111' }]);
});

test('files and a link in one job: the strip keeps counting the link while its result is on screen', async ({ page }) => {
  const job = () => done([ready('f1', 'first.png', 'a1'), linked({ artifactId: 'a2' })]);
  await start(page, { selections: { sel1: [file('f1', 'first.png', 1024)] }, link: () => ({ json: LINK }), job });
  await open(page);
  await choose(page);
  await tool(page).locator('.mt-strip [data-fi="panel"]').click();
  await tool(page).locator('.mt-panel details.mt-link summary').click();
  await tool(page).getByLabel('Public HTTPS media link').fill('https://example.org/photo.webp');
  await tool(page).locator('[data-fi="check"]').click();
  await expect(tool(page).locator('.mt-sum')).toHaveText('2 files · 2.0 MB · link from example.org, fetched when you prepare');
  await tool(page).locator('.mt-panel p [data-fi="panel"]').click();
  await act(page).click();
  await expect(tool(page).locator('.mt-done h2')).toHaveText('2 images compressed');
  await expect(tool(page).locator('.mt-sum')).toHaveText('2 files · 1.0 KB · link from example.org');
  // With a file still chosen, the tasks can be changed and run again: the link was for one job and is not counted again.
  await tool(page).locator('.mt-done [data-fi="again"]').click();
  await expect(tool(page).locator('.mt-sum')).toHaveText('1 file · 1.0 KB');
});
