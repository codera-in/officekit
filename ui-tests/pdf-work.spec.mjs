import { goTool } from './go-tool.mjs';
import { expect, test } from '@playwright/test';
import { buttonCount, openApp, rec, serveCatalogue } from './catalogue-real.mjs';

// A PDF job shows what the engine has really finished and can be stopped: still for a quick one, a counting card and
// Cancel for a long one, "Stopping…" until the engine has stopped, and nothing kept afterwards.
const TOOLS = [['pdf_merge', 'Merge PDFs'], ['pdf_to_images', 'PDF to images'], ['pdf_compress', 'Compress PDF']].map(([id, n]) => rec(id, n, 'PDF & Documents'));
const PDF = { status: 200, headers: { 'content-type': 'application/pdf', 'x-officekit-output-input-ratio': '0.5' }, body: '%PDF-1.7\n1 0 obj<<>>endobj\n%%EOF' };
const STOPPED = { status: 409, json: { detail: { code: 'cancelled', message: 'Stopped. Nothing was saved.' } } };
const small = name => ({ name, mimeType: 'application/pdf', buffer: Buffer.from('%PDF-1.4 sample'.padEnd(200)) });
const card = page => page.locator('#tresult .wk');

function makePdf(pages) {
  const objs = ['<< /Type /Catalog /Pages 2 0 R >>', `<< /Type /Pages /Kids [${Array.from({ length: pages }, (_, i) => `${4 + i * 2} 0 R`).join(' ')}] /Count ${pages} >>`,
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>'];
  for (let i = 0; i < pages; i++) {
    const text = `BT /F1 24 Tf 72 720 Td (Page ${i + 1}) Tj ET`;
    objs.push(`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 3 0 R >> >> /Contents ${5 + i * 2} 0 R >>`, `<< /Length ${text.length} >>\nstream\n${text}\nendstream`);
  }
  let out = '%PDF-1.4\n'; const at = [];
  objs.forEach((o, i) => { at.push(out.length); out += `${i + 1} 0 obj\n${o}\nendobj\n`; });
  const xref = out.length;
  out += `xref\n0 ${objs.length + 1}\n0000000000 65535 f \n${at.map(n => `${String(n).padStart(10, '0')} 00000 n \n`).join('')}trailer\n<< /Size ${objs.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF`;
  return { name: 'Invented report.pdf', mimeType: 'application/pdf', buffer: Buffer.from(out, 'latin1') };
}

async function start(page, tool, routes = {}) {
  await page.addInitScript(() => { window.__TAURI__ = { core: { invoke: async cmd => (cmd === 'license_state' ? 'active' : cmd === 'license_status' ? { device_slots_used: 1, device_slots_allowed: 1 } : null) }, event: { listen: async () => () => {} } }; });
  await serveCatalogue(page, { tools: TOOLS });
  for (const [path, fn] of Object.entries(routes)) await page.route(`**${path}`, fn);
  const problems = await openApp(page);
  await goTool(page, tool);
  return problems;
}
async function choose(page, files) {
  const fc = page.waitForEvent('filechooser');
  await page.locator('#v-tool [data-tact="choose"]').first().click();
  await (await fc).setFiles(files);
}

test('a quick job never flashes a card or a spinner', async ({ page }) => {
  await start(page, 'pdf_compress', { '/api/pdf/compress': r => r.fulfill(PDF) });
  await choose(page, small('a.pdf'));
  await page.evaluate(() => { window.__flash = []; new MutationObserver(() => { if (document.querySelector('#v-tool .wk, #v-tool .job, #abar .spin')) window.__flash.push(1); }).observe(document.body, { childList: true, subtree: true }); });
  await page.locator('#b-act').click();
  await expect(page.locator('#tresult .rcard')).toBeVisible();
  expect(await page.evaluate(() => window.__flash.length)).toBe(0);
});

test('a long job counts what the engine finished; Cancel waits for the engine, keeps the files and saves nothing', async ({ page }) => {
  const asked = [], ids = []; let status = { step: 'Joining the files', done: 3, total: 12, unit: 'file', state: 'running' }, finish;
  const problems = await start(page, 'pdf_merge', {
    '/api/pdf/merge': async r => { ids.push(r.request().headers()['x-officekit-work']); await new Promise(res => { finish = res; }); await r.fulfill(STOPPED); },
    '/api/running-work/**': r => { asked.push([r.request().method(), new URL(r.request().url()).pathname]); return r.fulfill({ json: { id: ids[0], ...status } }); },
  });
  await choose(page, [small('a.pdf'), small('b.pdf')]);
  await page.locator('#b-act').click();
  await expect(card(page).locator('.wk-t')).toHaveText('Merging…');
  await expect(card(page).locator('.wk-s')).toHaveText('Joining the files');
  await expect(card(page).locator('.wk-n')).toHaveText('3 of 12 files');
  await expect(card(page).locator('.wk-bar')).toHaveAttribute('aria-valuenow', '25');
  await expect(page.locator('#b-act')).toHaveText('Cancel');
  expect(await buttonCount(page)).toBeLessThanOrEqual(3);
  expect(await page.evaluate(() => window.OfficeKitTasks.runs().running.map(r => [r.done, r.total, r.unit, typeof r.cancel]))).toEqual([[3, 12, 'files', 'function']]);
  status = { step: 'Writing the new PDF', done: 40, total: 100, unit: 'percent', state: 'running' };
  await expect(card(page).locator('.wk-n')).toHaveText('40%');
  await page.locator('#b-act').click();
  await expect(page.locator('#b-act')).toHaveText('Stopping…');
  await expect(page.locator('#b-act')).toBeDisabled();
  await expect(card(page).locator('.wk-t')).toHaveText('Stopping…');
  expect(asked).toContainEqual(['POST', `/api/running-work/${ids[0]}/cancellations`]);
  finish();
  await expect(page.locator('#status')).toHaveText('Stopped. Nothing was saved.');
  await expect(card(page)).toHaveCount(0);
  await expect(page.locator('#tresult .rcard, #v-tool .errline')).toHaveCount(0);
  await expect(page.locator('#tinput .frow')).toHaveCount(2);
  await expect(page.locator('#tinput')).not.toHaveAttribute('inert', '');
  await expect(page.locator('#b-act')).toHaveText(/Merge/);
  await expect(page.locator('#b-act')).toBeEnabled();
  expect((await page.evaluate(() => window.OfficeKitPdfRuns.list()))[0]).toMatchObject({ state: 'cancelled', output: '', error: '' });
  expect(problems.filter(p => !/409/.test(p))).toEqual([]);
});

test('leaving and coming back finds the same job still counting', async ({ page }) => {
  let finish;
  await start(page, 'pdf_merge', {
    '/api/pdf/merge': async r => { await new Promise(res => { finish = res; }); await r.fulfill(PDF); },
    '/api/running-work/**': r => r.fulfill({ json: { id: 'x', step: 'Joining the files', done: 5, total: 12, unit: 'file', state: 'running' } }),
  });
  await choose(page, [small('a.pdf'), small('b.pdf')]);
  await page.locator('#b-act').click();
  await expect(card(page)).toBeVisible();
  await goTool(page, 'pdf_compress');
  await expect(card(page)).toHaveCount(0);
  await goTool(page, 'pdf_merge');
  await expect(card(page).locator('.wk-n')).toHaveText('5 of 12 files');
  await expect(page.locator('#b-act')).toHaveText('Cancel');
  finish();
  await expect(page.locator('#tresult .rcard')).toBeVisible();
});

test('the real engine: pictures of 50 pages count up, stop on Cancel, then run to the end', async ({ page }) => {
  test.setTimeout(90_000);
  const answers = [];
  page.on('response', r => { if (new URL(r.url()).pathname === '/api/pdf/images') answers.push(r.status()); });
  await start(page, 'pdf_to_images');
  await choose(page, makePdf(50));
  // The engine makes these 50 pictures in about 0.6 s and the count first shows after about 0.4 s (the largest job its
  // pixel limit allows is no slower). Cancel is pressed in the page the moment the count is drawn: a press sent from
  // here after seeing the count arrived, now and then, after the job had finished.
  await page.evaluate(() => {
    window.__pressed = null;
    const seen = new MutationObserver(() => {
      const n = document.querySelector('#tresult .wk .wk-n'), b = document.querySelector('#b-act');
      if (!n || !/^[\d,]+ of 50 pages$/.test(n.textContent)) return;
      seen.disconnect(); window.__pressed = { count: n.textContent, button: b.textContent.trim() }; b.click();
    });
    seen.observe(document.querySelector('#v-tool'), { childList: true, subtree: true, characterData: true });
  });
  await page.locator('#b-act').click();
  await expect.poll(() => page.evaluate(() => window.__pressed), { timeout: 20_000 }).toEqual({ count: expect.stringMatching(/^[\d,]+ of 50 pages$/), button: 'Cancel' });
  await expect(page.locator('#status')).toHaveText('Stopped. Nothing was saved.', { timeout: 20_000 });
  expect(answers).toEqual([409]);
  await page.locator('#b-act').click();
  await expect(page.locator('#tresult .rcard')).toBeVisible({ timeout: 60_000 });
  expect(answers).toEqual([409, 200]);
});
