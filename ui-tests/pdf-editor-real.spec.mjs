import { goTool } from './go-tool.mjs';
import { expect, test } from '@playwright/test';
import { buttonCount, openApp, rec, serveCatalogue } from './catalogue-real.mjs';

// Edit, Annotate & Sign PDF on a stubbed workspace API (plan 2026-12-20-redesign-phase-d3b-editor-statements, Task D3b-4):
// ui-tests/pdf-editor.spec.mjs's 1.0.190 assertions on the prototype's editor markup, plus opening from the app, export
// and the licence gate. `objects` and `pages` shape the document; every API call is recorded.
const TOOL = rec('pdf_editor', 'Edit, Annotate & Sign PDF', 'PDF & Documents');
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64');

async function start(page, { pages = 1, objects = [], lic = 'active', open = true, ocr = null, provider = null, size = [400, 600], queue = [], selections = {} } = {}) {
  await page.addInitScript(([lic, queue]) => {
    Object.assign(window, { __lic: lic, __calls: [], __queue: queue });
    const exempt = new Set(['license_state', 'license_status', 'result_copy_text', 'result_save', 'result_reveal']);
    window.__TAURI__ = {
      core: { invoke: async (cmd, args) => {
        window.__calls.push({ command: cmd, args: args === undefined ? null : JSON.parse(JSON.stringify(args)) });
        if (cmd === 'license_state') return window.__lic;
        if (cmd === 'license_status') return { device_slots_used: 1, device_slots_allowed: 3 };
        if (!exempt.has(cmd) && window.__lic !== 'active') throw 'license_required';
        if (cmd === 'result_save') return { state: 'saved', name: args.suggestedName };
        if (cmd === 'file_selection_open') return { id: 'sel-1', displayNames: ['example.pdf'], access: 'read' };
        if (cmd === 'file_intake_pending') { const q = window.__queue; window.__queue = []; return q; }
        return null;
      } },
      event: { listen: async () => () => {} },
    };
  }, [lic, queue]);
  await serveCatalogue(page, { tools: [TOOL] });
  const api = { calls: [], failRevision: false, revision: 0, previewScales: [] };
  const doc = { id: 'document', revision: 0, page_count: pages, pages: Array.from({ length: pages }, (_, i) => ({ page: i + 1, width: size[0], height: size[1], rotation: 0, crop_box: [0, 0, ...size] })), permissions: { can_edit: true, can_sign: true } };
  const answer = async route => {
    const req = route.request(), url = new URL(req.url()), path = url.pathname, method = req.method();
    let body = null; try { body = JSON.parse(req.postData() || 'null'); } catch { body = null; }
    api.calls.push({ path: path + url.search, method, body, form: (req.headers()['content-type'] || '').startsWith('multipart') ? req.postData() || '' : '' });
    if (path === '/api/pdf-documents') return route.fulfill({ status: 201, json: doc });
    if (method === 'DELETE') return route.fulfill({ status: 204 });
    if (path.includes('/previews/')) { api.previewScales.push(Number(url.searchParams.get('scale'))); return route.fulfill({ headers: { 'content-type': 'image/png' }, body: PNG }); }
    if (path.endsWith('/objects')) return route.fulfill({ json: { objects } });
    if (path.endsWith('/revisions')) {
      if (api.failRevision) return route.fulfill({ status: 409, json: { detail: 'Document changed' } });
      return route.fulfill({ status: 201, json: { revision: body.restore_revision === 0 ? ++api.revision + 100 : ++api.revision } });
    }
    if (path.endsWith('/exports')) return route.fulfill({ status: 202, json: { id: 'job-1', state: 'queued', phase: 'Queued' } });
    if (path === '/api/pdf-workspace-jobs/job-1') return route.fulfill({ json: { id: 'job-1', state: 'completed', result_ref: 'art-1' } });
    if (path === '/api/pdf-workspace-artifacts/art-1') return route.fulfill({ headers: { 'content-type': 'application/pdf' }, body: '%PDF-1.7 edited' });
    if (path.endsWith('/ocr-reviews') && ocr) return route.fulfill({ status: 202, json: ocr });
    if (path === '/api/pdf-signing-providers') return provider ? route.fulfill({ status: 201, json: provider }) : route.fulfill({ status: 422, json: { detail: 'Incorrect certificate password' } });
    return route.fulfill({ json: {} });
  };
  for (const [id, files] of Object.entries(selections)) {
    await page.route(`**/api/file-selections/${id}**`, route => {
      const req = route.request();
      api.calls.push({ path: new URL(req.url()).pathname, method: req.method(), body: req.postData() || '' });
      if (req.method() === 'DELETE') return route.fulfill({ status: 204 });
      if (req.url().endsWith('/subsets')) return route.fulfill({ status: 201, json: { id: 'sel-sub', displayNames: [], access: 'read', expiresAt: 0, files: [files[1]], offset: 0, hasMore: false } });
      return route.fulfill({ json: { id, displayNames: [], access: 'read', expiresAt: 0, files, offset: 0, hasMore: false } });
    });
  }
  for (const glob of ['**/api/pdf-documents**', '**/api/pdf-workspace-**', '**/api/pdf-signing-providers**']) await page.route(glob, answer);
  const problems = await openApp(page);
  if (queue.length) return { api, problems };
  await goTool(page, 'pdf_editor');
  await expect(page.locator('#v-tool')).toBeVisible();
  if (open) {
    await page.locator('#v-tool [data-pe="open"]').click();
    await expect(page.locator('#status')).toContainText('PDF ready');
  }
  return { api, problems };
}
const ed = page => page.locator('#v-tool .pcx-ed');
const primary = page => page.locator('#abar .btn.primary:visible');
const lastRevision = api => api.calls.filter(c => c.path.endsWith('/revisions')).at(-1).body;
const idle = page => expect(page.locator('#v-tool .pcx-ed')).toHaveAttribute('aria-busy', 'false');
const placeByCoordinates = async page => { await idle(page); await page.locator('.pcx-side summary', { hasText: 'Place by coordinates' }).click(); await page.getByRole('button', { name: 'Place on page' }).click(); };

test('a PDF from the intake opens by its selection, narrowed to that file, never uploaded', async ({ page }) => {
  const { api, problems } = await start(page, { open: false, queue: [{ id: 'sel-finder', intakeSource: 'launcher', intakeTool: 'pdf_editor' }],
    selections: { 'sel-finder': [{ id: '11111111-1111-4111-8111-111111111111', name: 'Lease.pdf', size_bytes: 20 }, { id: '22222222-2222-4222-8222-222222222222', name: 'Other.pdf', size_bytes: 20 }] } });
  await page.getByRole('checkbox', { name: /Lease\.pdf/ }).uncheck();
  await page.getByRole('radio', { name: /Edit, annotate & sign PDF/ }).click();
  await expect(page.locator('#status')).toContainText('PDF ready');
  await expect(page.locator('#v-tool .pcx-edhead b')).toHaveText('Other.pdf');
  expect(JSON.parse(api.calls.find(c => c.path.endsWith('/subsets')).body)).toEqual({ fileIds: ['22222222-2222-4222-8222-222222222222'] });
  const opened = api.calls.find(c => c.path === '/api/pdf-documents' && c.method === 'POST').form;
  expect(opened).toMatch(/name="selection_id"\r\n\r\nsel-sub/);
  expect(opened).not.toMatch(/name="file"/);
  // The tool choice reads the file for its preview; the editor itself never does.
  expect(api.calls.slice(api.calls.findIndex(c => c.path === '/api/pdf-documents')).some(c => c.path.endsWith('/content'))).toBe(false);
  expect(problems).toEqual([]);
});

test('opened from the intake, ⌘Z with focus on the bottom bar undoes in the editor and never leaves it', async ({ page }) => {
  const { api } = await start(page, { open: false, queue: [{ id: 'sel-finder', intakeSource: 'launcher', intakeTool: 'pdf_editor' }],
    selections: { 'sel-finder': [{ id: '11111111-1111-4111-8111-111111111111', name: 'Lease.pdf', size_bytes: 20 }] } });
  await expect(page.locator('#status')).toContainText('PDF ready');
  // Nothing to undo yet: ⌘Z is still the editor's, not the intake's Back.
  await primary(page).focus();
  await page.keyboard.press('Meta+z');
  await expect(ed(page)).toBeVisible();
  await page.getByRole('button', { name: 'Text', exact: true }).click();
  await placeByCoordinates(page);
  await expect(page.locator('#status')).toContainText('Changes applied');
  await idle(page);
  await primary(page).focus();
  await page.keyboard.press('Meta+z');
  await expect.poll(() => lastRevision(api)).toEqual({ base_revision: 1, restore_revision: 0 });
  await expect(ed(page)).toBeVisible();
});

test('no PDF open: Choose PDF… sits in the drop zone and the bottom bar has no action', async ({ page }) => {
  const { problems } = await start(page, { open: false });
  await expect(page.locator('#v-tool .drop').getByRole('button', { name: 'Choose PDF…' })).toBeVisible();
  await expect(page.locator('#v-tool')).not.toContainText('Lease-agreement');
  await expect(page.locator('#abar .btn:visible')).toHaveCount(0);
  await expect(ed(page)).toHaveCount(0);
  expect(await buttonCount(page)).toBe(1);
  expect(problems).toEqual([]);
});

test('Choose PDF… opens the native selection; Close releases the document', async ({ page }) => {
  const { api } = await start(page);
  expect(api.calls[0].form).toContain('name="selection_id"');
  await expect(ed(page).locator('.pcx-edhead b')).toHaveText('example.pdf');
  await expect(primary(page)).toHaveText('Download PDF');
  await page.getByRole('button', { name: 'Close', exact: true }).click();
  await expect(page.locator('#v-tool [data-pe="open"]')).toBeVisible();
  expect(api.calls.some(c => c.method === 'DELETE' && c.path === '/api/pdf-documents/document')).toBe(true);
});

test('dropping a PDF on the editor opens it', async ({ page }) => {
  const { api } = await start(page, { open: false });
  await page.locator('#v-tool .drop').evaluate(z => { const d = new DataTransfer(); d.items.add(new File(['%PDF-1.7'], 'dropped.pdf', { type: 'application/pdf' })); for (const t of ['dragover', 'drop']) z.dispatchEvent(new DragEvent(t, { bubbles: true, cancelable: true, dataTransfer: d })); });
  await expect(page.locator('#status')).toContainText('PDF ready');
  await expect(ed(page).locator('.pcx-edhead b')).toHaveText('dropped.pdf');
  expect(api.calls[0].path).toBe('/api/pdf-documents');
});

test('a click during an opening motion does not make it play again on the next change', async ({ page }) => {
  await start(page);
  await page.waitForTimeout(800); // the opening motion and its watch are over
  const replayed = await page.evaluate(async () => {
    const view = document.querySelector('#v-tool'), animate = Element.prototype.animate, wait = ms => new Promise(r => setTimeout(r, ms));
    const tool = name => [...view.querySelectorAll('button')].find(b => b.textContent.trim() === name || b.getAttribute('aria-label') === name);
    // A motion is running (the view opens from 460 px) when a tool is chosen; it ends while the page is still watched.
    const h = view.getBoundingClientRect().height;
    view._dz = view.animate({ height: ['300px', `${h}px`], overflow: ['clip', 'clip'] }, 300); view._dzTo = h; view._dz.onfinish = () => { view._dz = null; };
    await wait(60); tool('Pan').click(); await wait(400);
    let n = 0; Element.prototype.animate = function (...a) { if (this === view) n++; return animate.apply(this, a); };
    view.classList.add('t1'); await wait(60); view.classList.remove('t1'); Element.prototype.animate = animate;
    return n;
  });
  expect(replayed).toBe(0);
});

test('text placement, undo and a stale revision keep the document consistent', async ({ page }) => {
  const { api } = await start(page);
  await page.getByRole('button', { name: 'Text', exact: true }).click();
  await page.getByLabel('Text', { exact: true }).fill('Approved note');
  await placeByCoordinates(page);
  await expect(page.locator('#status')).toContainText('Changes applied');
  expect(lastRevision(api).operations[0]).toMatchObject({ kind: 'annotation', annotation_type: 'text', page: 1, text: 'Approved note', rect: [36, 36, 196, 76] });
  await expect(page.getByRole('button', { name: 'Select', exact: true })).toHaveAttribute('aria-pressed', 'true');
  await idle(page);
  await page.getByRole('button', { name: 'Undo', exact: true }).click();
  await expect(page.locator('#status')).toContainText('Revision restored');
  await idle(page);
  expect(lastRevision(api)).toEqual({ base_revision: 1, restore_revision: 0 });
  await expect(page.getByRole('button', { name: 'Redo', exact: true })).toBeEnabled();
  // ⇧⌘Z redoes, ⌘Z undoes, from the page.
  await page.locator('svg[role="application"]').focus();
  await page.keyboard.press('Meta+Shift+z');
  await expect.poll(() => lastRevision(api)).toEqual({ base_revision: 102, restore_revision: 1 });
  await idle(page);
  await page.keyboard.press('Meta+z');
  await expect.poll(() => lastRevision(api)).toEqual({ base_revision: 3, restore_revision: 0 });
  await idle(page);
  api.failRevision = true;
  await page.getByRole('button', { name: 'Text', exact: true }).click();
  await placeByCoordinates(page);
  await expect(page.locator('#status [role="alert"]')).toContainText('Document changed Reopen the document if its revision changed.');
});

test('every mode shows exactly one primary action', async ({ page }) => {
  const image = { id: 'img', kind: 'image', page: 1, x: 40, y: 40, width: 100, height: 80, editable: true };
  await start(page, { objects: [image] });
  const check = async label => { await expect(primary(page)).toHaveCount(1); await expect(primary(page)).toHaveText(label); };
  await check('Download PDF');
  for (const tool of ['Pen', 'Highlight', 'Text', 'Shapes', 'Eraser', 'Pan']) { await page.getByRole('button', { name: tool, exact: true }).click(); await check('Download PDF'); }
  await page.getByRole('button', { name: 'Edit', exact: true }).click();
  await expect(page.getByRole('group', { name: 'Edit tools' })).toBeVisible();
  await expect(page.getByRole('group', { name: 'Annotate tools' })).toBeHidden();
  for (const tool of ['Edit text', 'Edit images', 'Add text', 'Add image']) { await page.getByRole('button', { name: tool, exact: true }).click(); await check('Download PDF'); }
  await page.getByRole('button', { name: 'Recognise scanned text', exact: true }).click(); await check('Recognise this page');
  await page.getByRole('button', { name: 'Sign', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Signature appearance', exact: true })).toHaveAttribute('aria-pressed', 'true'); await check('Download PDF');
  await page.getByRole('button', { name: 'Sign with certificate', exact: true }).click(); await check('Read certificates');
  await expect(page.getByRole('button', { name: 'Check existing signatures' })).toBeVisible();
});

test('Shapes keeps the last shape and offers the five shapes in its settings', async ({ page }) => {
  await start(page);
  await page.getByRole('button', { name: 'Shapes', exact: true }).click();
  const shapes = page.getByRole('group', { name: 'Shape', exact: true });
  await expect(shapes.getByRole('button')).toHaveText(['Rectangle', 'Circle', 'Line', 'Arrow', 'Text callout']);
  await shapes.getByRole('button', { name: 'Arrow' }).click();
  await expect(page.locator('.pcx-side h2')).toHaveText('Arrow');
  await page.getByRole('button', { name: 'Select', exact: true }).click(); await page.getByRole('button', { name: 'Shapes', exact: true }).click();
  await expect(page.getByRole('group', { name: 'Shape', exact: true }).getByRole('button', { name: 'Arrow' })).toHaveAttribute('aria-pressed', 'true');
  await expect(page.getByRole('button', { name: 'Shapes', exact: true })).toHaveAttribute('aria-pressed', 'true');
});

test('one Apply edit sends an image rotation and crop together; Esc brings Download back', async ({ page }) => {
  const image = { id: 'img', kind: 'image', page: 1, x: 40, y: 40, width: 100, height: 80, editable: true };
  const { api } = await start(page, { objects: [image] });
  await page.locator('[data-pdf-selection]').selectOption('img');
  await expect(primary(page)).toHaveText('Download PDF');
  await page.getByLabel('Rotate image').selectOption('90');
  await expect(primary(page)).toHaveText('Apply edit');
  await page.locator('svg[role="application"]').focus(); await page.keyboard.press('Escape');
  await expect(primary(page)).toHaveText('Download PDF');
  await page.locator('[data-pdf-selection]').selectOption('img');
  await page.getByLabel('Rotate image').selectOption('90');
  await page.getByText('Crop image · intrinsic pixels').click(); await page.getByLabel('Left', { exact: true }).fill('4');
  await primary(page).click();
  await expect(page.locator('#status')).toContainText('Changes applied');
  const ops = lastRevision(api).operations;
  expect(ops.map(op => op.action)).toEqual(['rotate', 'crop']);
  expect(ops[1]).toMatchObject({ object_id: 'img', image_crop: [4, 0, 0, 0], rect: [40, 40, 140, 120] });
});

test('the page list shows every page and moves the page view', async ({ page }) => {
  await start(page, { pages: 12 });
  const pages = page.getByRole('navigation', { name: 'Pages' }).getByRole('button');
  await expect(pages).toHaveCount(12);
  await expect(pages.first()).toHaveAttribute('aria-current', 'page');
  await page.getByRole('button', { name: 'Page 7', exact: true }).click();
  await expect(page.getByRole('spinbutton', { name: 'Page' })).toHaveValue('7');
  await expect(page.getByRole('button', { name: 'Page 7', exact: true })).toHaveAttribute('aria-current', 'page');
  await page.keyboard.press('ArrowDown');
  await expect(page.getByRole('spinbutton', { name: 'Page' })).toHaveValue('8');
  await expect(ed(page).locator('.pcx-edhead')).toContainText('12 pages');
});

test('certificate credentials are cleared after provider failure', async ({ page }) => {
  await start(page);
  await page.getByRole('button', { name: 'Sign', exact: true }).click();
  await page.getByRole('button', { name: 'Sign with certificate' }).click();
  await page.getByRole('button', { name: 'Choose certificate…' }).click();
  await page.getByLabel('Certificate password / token PIN').fill('wrong-secret');
  await primary(page).click();
  await expect(page.getByLabel('Certificate password / token PIN')).toHaveValue('');
  await expect(page.locator('#status [role="alert"]')).toContainText('Incorrect certificate password');
  expect(await page.locator('#status').textContent()).not.toContain('wrong-secret');
});

test('the page opens at Fit width; Fit page uses the visible area and zoom requests sharper previews', async ({ page }) => {
  const { api } = await start(page, { size: [450, 780] });
  const paper = page.locator('.pcx-paper'), zoom = page.getByRole('combobox', { name: 'Zoom' });
  const area = () => paper.evaluate(el => { const s = el.parentElement, c = getComputedStyle(s); return { x: s.clientWidth - parseFloat(c.paddingLeft) - parseFloat(c.paddingRight), y: s.clientHeight - parseFloat(c.paddingTop) - parseFloat(c.paddingBottom) }; });
  const width = () => paper.evaluate(el => el.getBoundingClientRect().width);
  await expect(zoom).toHaveValue('width');
  expect(await width()).toBeCloseTo((await area()).x, 0);
  await zoom.selectOption('page');
  await expect.poll(async () => { const a = await area(); return Math.abs(await width() - 450 * Math.min(a.x / 450, a.y / 780)); }).toBeLessThan(1);
  await zoom.selectOption('1.25');
  expect(await width()).toBeCloseTo(450 * 1.25, 0);
  await zoom.selectOption('4');
  await expect.poll(() => Math.max(...api.previewScales)).toBeGreaterThan(1);
  // The page area is the tallest part of the editor.
  const h = await ed(page).evaluate(r => ({ main: r.querySelector('.pcx-edmain').getBoundingClientRect().height, head: r.querySelector('.pcx-edhead').getBoundingClientRect().height, bar: r.querySelector('.pcx-edbar').getBoundingClientRect().height }));
  expect(h.main).toBeGreaterThan(500);
  expect(h.head + h.bar).toBeLessThan(140);
});

test('styled movement, certificate placement and reviewed OCR retain their visible context', async ({ page }) => {
  const object = { id: 'ink', kind: 'annotation', page: 1, x: 20, y: 30, width: 50, height: 40, editable: true, annotation_type: 'freehand', text: '', color: '#123456', outer_color: '#abcdef', stroke_width: 5, outer_width: 3, font: 'Courier', font_size: 24, points: [[20, 30], [70, 70]] };
  const { api } = await start(page, { objects: [object], ocr: { id: 'ocr', state: 'ready', result: { review_id: 'review', regions: [{ id: 'r1', page: 1, rect: [20, 520, 120, 560], text: 'Scanned text' }] } },
    provider: { id: 'provider', certificates: [{ id: 'cert', subject: 'Test signer', issuer: 'Test issuer', valid_from: '2026-01-01', valid_until: '2027-01-01' }] } });
  await page.locator('[data-pdf-selection]').selectOption('ink');
  await page.locator('svg[role="application"]').focus(); await page.keyboard.press('ArrowRight');
  await expect(page.locator('#status')).toContainText('Changes applied');
  expect(lastRevision(api).operations[0]).toMatchObject({ color: '#123456', outer_color: '#abcdef', stroke_width: 5, outer_width: 3, font: 'Courier', font_size: 24, points: [[21, 30], [71, 70]] });
  await page.getByRole('button', { name: 'Sign', exact: true }).click();
  await page.getByRole('button', { name: 'Sign with certificate', exact: true }).click();
  await expect(primary(page)).toHaveText('Read certificates');
  await expect(page.locator('.pcx-side .btn')).toHaveCount(0);
  await page.getByText('Place by coordinates').click();
  await page.getByLabel('X', { exact: true }).fill('65');
  await expect(page.locator('[data-signature-placement]')).toHaveAttribute('x', '65');
  await page.getByRole('button', { name: 'Choose certificate…' }).click();
  await expect(page.locator('.pcx-side')).toContainText('example.pdf · ');
  await page.getByLabel('Certificate password / token PIN').fill('secret');
  await primary(page).click();
  await expect(page.getByText(/Valid: 2026-01-01 — 2027-01-01/)).toBeVisible();
  await expect(page.getByLabel('Certificate password / token PIN')).toHaveValue('');
  expect(api.calls.find(c => c.path === '/api/pdf-signing-providers').form).toContain('name="selection_id"');
  await expect(primary(page)).toHaveText('Sign PDF');
  await page.getByRole('button', { name: 'Edit', exact: true }).click();
  await page.getByRole('button', { name: 'Recognise scanned text', exact: true }).click();
  await primary(page).click();
  await expect(page.getByRole('img', { name: /Original scan region on page 1/ })).toBeVisible();
  await page.getByLabel('Recognised region r1').fill('Corrected scan');
  await page.getByLabel('I reviewed the text and accept page rasterisation and font/layout changes').check();
  await expect(primary(page)).toHaveText('Apply reviewed text');
  await primary(page).click();
  await expect(page.locator('#status')).toContainText('Changes applied');
  expect(lastRevision(api).operations[0]).toMatchObject({ kind: 'apply_ocr', region_id: 'r1', review_id: 'review', text: 'Corrected scan', rect: [20, 520, 120, 560] });
});

test('Download PDF exports the current revision and saves edited.pdf', async ({ page }) => {
  const { api } = await start(page);
  await primary(page).click();
  await expect(page.locator('#status')).toContainText('Saved edited.pdf.');
  expect(api.calls.find(c => c.path.endsWith('/exports')).body).toEqual({ revision: 0 });
  const saved = await page.evaluate(() => window.__calls.filter(c => c.command === 'result_save').map(c => c.args.suggestedName));
  expect(saved).toEqual(['edited.pdf']);
});

test('locked: Choose PDF… asks to activate and opens nothing; the editor keys stay off other pages', async ({ page }) => {
  const { api } = await start(page, { lic: 'locked', open: false });
  await expect(page.locator('#v-tool .freeline')).toContainText('part of the full version');
  await page.locator('#v-tool [data-pe="open"]').click();
  await expect(page.locator('#v-activate, #sheet.on, .activate')).not.toHaveCount(0);
  expect(api.calls).toHaveLength(0);
});
