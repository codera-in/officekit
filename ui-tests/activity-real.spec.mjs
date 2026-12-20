import { expect, test } from '@playwright/test';
import { buttonCount, noHorizontalOverflow, openApp, rec, serveCatalogue } from './catalogue-real.mjs';

// Activity on a stubbed API (plan 2026-12-20-redesign-phase-e-activity-history, Task E-3): this session's real runs, as
// 1.0.190's officekit-activity.js kept them; the prototype's sample tasks never show.
const TOOLS = [rec('find_files', 'Find files', 'File Utilities'), rec('empty_file_finder', 'Empty file finder', 'File Utilities'),
  rec('pdf_merge', 'Merge PDFs', 'PDF & Documents'), rec('image_batch', 'Resize, convert & compress', 'Images'), rec('loan_emi', 'Loan EMI', 'Calculators')];
const SAMPLE = /Holiday photos|Q4 board pack|Home folder|12 photos|Lease-agreement|Working on your files/;

async function start(page, { jobState = () => 'running' } = {}) {
  await page.addInitScript(() => {
    window.__calls = [];
    const invoke = async (cmd, args) => {
      window.__calls.push(cmd);
      if (cmd === 'license_state') return 'active';
      if (cmd === 'license_status') return { device_slots_used: 1, device_slots_allowed: 3 };
      if (cmd === 'file_intake_pending') return [];
      if (cmd === 'file_selection_open') return { id: 's1', displayNames: ['Projects'], access: 'read' };
      return null;
    };
    window.__TAURI__ = { core: { invoke }, event: { listen: async () => () => {} } };
  });
  await serveCatalogue(page, { tools: TOOLS });
  const hits = { cancelled: 0 };
  await page.route('**/api/file-jobs**', route => {
    const req = route.request(), url = new URL(req.url());
    if (req.method() === 'POST' && url.pathname === '/api/file-jobs') return route.fulfill({ json: { id: 'job1', state: 'queued' } });
    if (url.pathname.endsWith('/cancellations')) { hits.cancelled++; return route.fulfill({ json: {} }); }
    if (url.pathname.endsWith('/results')) return route.fulfill({ json: { scanned: 0, counts: {}, lists_capped: false, denied_folders: 0, old_files: [], empty_files: [], empty_folders: [], broken_links: [], wrong_extension: [], modified_between: [] } });
    return route.fulfill({ json: { state: hits.cancelled ? 'cancelled' : jobState(), progress: 1234, total: 5000 } });
  });
  const problems = await openApp(page);
  return { hits, problems };
}
const nav = (page, k) => page.locator(`.ni[data-nav="${k}"]`).click();
const openTool = async (page, id) => { await nav(page, 'tools'); await page.locator(`#v-tools .tl[data-tool="${id}"]`).first().dispatchEvent('click'); await expect(page.locator('#v-tool')).toBeVisible(); };
// Runs put in one of the tools' lists, as a tool would record them.
const inject = (page, runs) => page.evaluate(list => {
  const now = Date.now(), iso = m => new Date(now - m * 60000).toISOString();
  const made = list.map(r => ({ title: '', output: '', error: '', ...r, started: iso(r.started ?? 5), finished: r.finished === undefined ? null : iso(r.finished),
    ...(r.cancellable ? { cancel() { window.__stopped = (window.__stopped || 0) + 1; } } : {}) }));
  window.OfficeKitImageRuns = { list: () => made.map(r => ({ ...r })) };
}, runs);

test('nothing has run yet: no sample tasks, no badge, the empty card', async ({ page }) => {
  const { problems } = await start(page);
  await expect(page.locator('#actbadge')).toBeHidden();
  await nav(page, 'activity');
  const v = page.locator('#v-activity');
  await expect(v.locator('.sechead h2').first()).toHaveText('Running · 0');
  await expect(v).toContainText('No active operations');
  await expect(v).not.toContainText(SAMPLE);
  await expect(v.locator('.ok-task')).toHaveCount(0);
  expect(await buttonCount(page)).toBeLessThanOrEqual(3);
  expect(await noHorizontalOverflow(page)).toBe(true);
  expect(problems).toEqual([]);
});

test('running and finished runs: progress, badge, strip, Cancel, Continue in background and Return to tool', async ({ page }) => {
  await start(page);
  await inject(page, [
    { id: 'a', tool: 'image_batch', title: 'Resize, convert & compress', state: 'running', done: 12, total: 48, unit: 'photos', cancellable: true, started: 1 },
    { id: 'b', tool: 'pdf_merge', title: 'Merge PDFs', state: 'done', output: 'first_merged.pdf', finished: 2 },
    { id: 'c', tool: 'pdf_merge', title: 'Merge PDFs', state: 'failed', error: 'The file is damaged.', finished: 3 },
    { id: 'old', tool: 'pdf_merge', title: 'Merge PDFs', state: 'done', output: 'old.pdf', started: 40, finished: 31 },
  ]);
  await expect(page.locator('#actbadge')).toHaveText('1');
  await nav(page, 'activity');
  const v = page.locator('#v-activity');
  const cards = v.locator('.ok-task');
  await expect(cards).toHaveCount(3);
  await expect(cards.nth(0)).toContainText('Resize, convert & compress');
  await expect(cards.nth(0)).toContainText('12 of 48 photos · 36 remaining');
  await expect(cards.nth(0).locator('[role=progressbar]')).toHaveAttribute('aria-valuenow', '25');
  await expect(cards.nth(1)).toContainText('Complete');
  await expect(cards.nth(1)).toContainText('first_merged.pdf');
  await expect(cards.nth(2)).toContainText('Could not complete');
  await expect(cards.nth(2)).toContainText('The file is damaged.');
  await expect(v).not.toContainText('old.pdf');
  expect(await buttonCount(page)).toBeLessThanOrEqual(3);

  await cards.nth(0).locator('[data-ok-task="cancel"]').click();
  expect(await page.evaluate(() => window.__stopped)).toBe(1);
  await expect(cards.nth(0)).toContainText('Stopping…');
  await expect(cards.nth(0).locator('[data-ok-task="cancel"]')).toHaveCount(0);

  // The strip shows on other pages, not on Home or Activity.
  await nav(page, 'tools');
  await expect(page.locator('#ok-strip')).toBeVisible();
  await expect(page.locator('#ok-strip')).toContainText('Resize, convert & compress');
  await nav(page, 'start');
  await expect(page.locator('#ok-strip')).toBeHidden();
  await nav(page, 'activity');
  await v.locator('[data-ok-task="bg"]').first().click();
  await expect(page.locator('#v-tools')).toBeVisible();
  await expect(page.locator('#ok-strip')).toBeHidden();
  await nav(page, 'activity');
  await expect(cards.nth(0).locator('[data-ok-task="open"]')).toHaveText('Return to tool');
  await cards.nth(0).locator('[data-ok-task="open"]').click();
  await expect(page.locator('#v-tool')).toBeVisible();
  await expect(page.locator('#crumbs')).toContainText('Resize, convert & compress');
});

test('recent results keep the newest 20; long names hold the layout', async ({ page }) => {
  await start(page);
  await inject(page, Array.from({ length: 25 }, (_, i) => ({ id: `r${i}`, tool: 'pdf_merge', title: 'Merge PDFs', state: 'done', output: `${'very-long-output-name-'.repeat(8)}${i}.pdf`, finished: 1 + i / 10 })));
  await nav(page, 'activity');
  await expect(page.locator('#v-activity .ok-task')).toHaveCount(20);
  await expect(page.locator('#actbadge')).toBeHidden();
  expect(await noHorizontalOverflow(page)).toBe(true);
});

test('a real file job is listed while it runs, and Cancel posts its cancellation', async ({ page }) => {
  const { hits, problems } = await start(page);
  await openTool(page, 'empty_file_finder');
  await page.locator('#v-tool [data-mfpick="folder"]').click();
  await expect(page.locator('#actbadge')).toHaveText('1');
  // On its own page the strip stays away; elsewhere it shows.
  await expect(page.locator('#ok-strip')).toBeHidden();
  await nav(page, 'activity');
  const card = page.locator('#v-activity .ok-task').first();
  await expect(card).toContainText('Empty file finder · Search');
  await expect(card).toContainText('1,234 of 5,000 items');
  await card.locator('[data-ok-task="cancel"]').click();
  await expect.poll(() => hits.cancelled).toBe(1);
  await expect(page.locator('#v-activity .ok-task').first()).toContainText('Cancelled');
  await expect(page.locator('#actbadge')).toBeHidden();
  expect(problems).toEqual([]);
});
