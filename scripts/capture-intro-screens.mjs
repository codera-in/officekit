// Takes the first-open film's screens (ui/intro/screens) from the fixture app, so the film always shows the app as it is
// now. Run after a change to the app's look: npm run build:ui && node scripts/capture-intro-screens.mjs && npm run build:ui
import { spawn } from 'node:child_process';
import { writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { webkit } from '@playwright/test';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..'), port = '19947';
const click = (page, sel) => page.locator(sel).locator('visible=true').first().click();
const SCREENS = {
  voice: ['voice_transcription', async page => {
    await click(page, '#v-tool [data-pgdl]'); await click(page, '#v-tool .recbtn'); await page.waitForTimeout(2500);
  }, '.pg-rec .pg-live, .pg-rec .timer, .pg-wave i'],
  mask: ['pii_redaction', async page => { await click(page, '#v-tool .drop .btn'); await click(page, 'text=Scan for personal information'); }, 'pre.out .pii-hit.masked'],
  shot: ['screenshot_editor', page => click(page, '#v-tool .drop .btn'), '#secanvas [data-ln="1"]'],
  invoice: ['invoice_manager', async () => {}, 'table'],
  storage: ['storage_analyzer', async () => {}, '.card .bar i'],
};
const server = spawn('node', ['scripts/ui-test-static-server.mjs', 'dist-ui', port], { cwd: root, stdio: 'ignore' });
const browser = await webkit.launch();
try {
  await new Promise(done => setTimeout(done, 700));
  await Promise.all(Object.entries(SCREENS).map(async ([name, [tool, steps, needs]]) => {
    const page = await browser.newPage({ viewport: { width: 1220, height: 800 } }); page.setDefaultTimeout(8000);
    await page.goto(`http://127.0.0.1:${port}/fixture/?fixture=prototype`); await page.waitForFunction(() => window.__okReview);
    await page.evaluate(id => { window.__okReview.lic('active'); window.__okReview.tool(id); }, tool); await steps(page);
    await page.locator(`#v-tool :is(${needs})`).first().waitFor({ state: 'attached' }); await page.waitForTimeout(600);
    const html = await page.evaluate(() => {
      const w = document.querySelector('#win').cloneNode(true);
      w.querySelectorAll('.view:not(.on),.toasts,.toast,#sheet,#pal,#drawer,#qc,#intro,iframe,script').forEach(n => n.remove());
      w.querySelectorAll('[style*="animation"]').forEach(n => { n.style.animation = ''; }); w.removeAttribute('style'); return w.outerHTML;
    });
    await writeFile(path.join(root, 'ui', 'intro', 'screens', `${name}.html`), html); console.log(name, html.length); await page.close();
  }));
} finally { await browser.close(); server.kill(); }
