import { mkdtemp, mkdir, readdir, readFile, realpath, rm, writeFile, appendFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { expect, test } from '@playwright/test';
import { routeAuthenticatedApi } from './authenticated-app.mjs';

// The sweep: every tool in the real app against the real local engines. It gives each tool something to work on, runs
// it, then presses every control once and writes down what a person would call a bug: an error, a control that does
// nothing, work that never ends, text cut off, or something under the bar. Slow, so it runs only when asked:
//   OFFICEKIT_SWEEP=/a/folder npx playwright test --project=desktop-webkit sweep
// Its findings go to <folder>/<tool>.json; a person reads them. Only an uncaught page error fails it.
// With OFFICEKIT_SWEEP_LOOK=1 it only pictures each tool ready to run and done (<tool>-1.png, <tool>-2.png), and
// OFFICEKIT_SWEEP_FILES names a folder whose files stand in for the ones below.
// It works in a folder of its own. Quitting apps, storage, the Trash, the network and support are blocked outright.
const OUT = process.env.OFFICEKIT_SWEEP, LOOK = !!process.env.OFFICEKIT_SWEEP_LOOK;
const API = `http://127.0.0.1:${process.env.OFFICEKIT_UI_TEST_API_PORT || '19873'}`;
const GRANT = { authorization: `Bearer ${process.env.OFFICEKIT_UI_TEST_TOKEN}`, 'x-officekit-native-grant': process.env.OFFICEKIT_UI_TEST_NATIVE_GRANT_TOKEN };
const NEVER = /\/api\/(system\/processes|trash|support|network|communications|storage|application|startup)/;
// These read and change the whole Mac, not the sweep's folder. They have specs of their own, on made-up answers.
const WHOLE_MAC = new Set(['similar_images', 'dup_finder', 'storage_analyzer', 'applications', 'trash_restore', 'startup_items']);
const TOOLS = JSON.parse(await readFile(new URL('../ui/tools.json', import.meta.url), 'utf8'));
const FIX = new URL('../tests/fixtures/', import.meta.url);
let dir;
test.beforeAll(async () => { if (!OUT) return; await mkdir(OUT, { recursive: true });
  dir = await realpath(await mkdtemp(path.join(tmpdir(), 'officekit-sweep-'))); const w = (n, d) => writeFile(path.join(dir, n), d);
  await w('report.pdf', await readFile(new URL('pdf-page-management-source.pdf', FIX))); await w('second.pdf', await readFile(new URL('pdf-page-management-source.pdf', FIX)));
  await w('locked.pdf', await readFile(new URL('pdf-protect-source.pdf', FIX)));
  await w('sales.csv', 'name,city,amount\nAsha,Pune,1200\nBen,Leeds,800\nAsha,Pune,1200\nCara,Rome,\n'); await w('notes.md', '# Notes\n\nHello **world**\n'); await w('data.json', '{"a":1,"b":[1,2]}');
  await w('copy-a.txt', 'same text'); await w('copy-b.txt', 'same text'); await w('empty.txt', '');
  for (const [n, f] of [['photo.jpg', 'similar-images/cc0/dandelion.jpg'], ['photo-2.jpg', 'similar-images/cc0/landscape.jpg']]) await w(n, await readFile(new URL(f, FIX)));
  await w('tone.mp3', await readFile(new URL('media/audio-tone.mp3', FIX)));
  if (process.env.OFFICEKIT_SWEEP_FILES) for (const n of await readdir(process.env.OFFICEKIT_SWEEP_FILES)) await w(n, await readFile(path.join(process.env.OFFICEKIT_SWEEP_FILES, n))); });
test.afterAll(async () => { if (dir) await rm(dir, { recursive: true, force: true }); }); // made above, by this file

const picture = page => page.evaluate(() => { const c = document.createElement('canvas'); c.width = 640; c.height = 420; const x = c.getContext('2d'); x.fillStyle = '#e8eefc'; x.fillRect(0, 0, 640, 420); x.fillStyle = '#4f46e5'; x.fillRect(60, 60, 220, 160); x.fillStyle = '#111'; x.font = '40px Helvetica'; x.fillText('Invoice 2041', 60, 320); return c.toDataURL('image/png').split(',')[1]; });

for (const tool of TOOLS.filter(t => !WHOLE_MAC.has(t.id))) {
  test(`sweep ${tool.id}`, async ({ page, request }) => {
    test.skip(!OUT, 'set OFFICEKIT_SWEEP to a folder'); test.setTimeout(150_000);
    const found = [], note = (kind, what, more = '') => { if (!found.some(f => f.kind === kind && f.what === what)) found.push({ kind, what, more: String(more).slice(0, 300) }); };
    let last = 'opening'; const errors = [];
    page.on('pageerror', e => { errors.push(e.message); note('error', last, e.message); });
    page.on('response', r => { if (r.status() >= 500 && !NEVER.test(r.url())) note('server', last, `${r.status()} ${new URL(r.url()).pathname}`); else if (r.status() === 404 && /\/api\//.test(r.url()) && !/latest/.test(r.url())) note('missing route', last, new URL(r.url()).pathname); });
    page.on('dialog', d => d.dismiss().catch(() => {}));
    await page.addInitScript(() => {
      Object.assign(window, { __calls: 0, __sel: [] });
      const kept = { file_intake_pending: [], license_state: 'active', license_status: { device_slots_used: 1, device_slots_allowed: 1 } };
      window.__TAURI__ = { core: { invoke: async (cmd, args) => { window.__calls++; if (cmd in kept) return kept[cmd];
        if (cmd === 'file_selection_open') return window.__pick ? window.__pick() : null;
        if (cmd === 'result_save') return { state: 'saved', name: args && args.suggestedName }; if (cmd === 'app_settings_status') return { setupDone: true, setupVersion: 1 };
        return null; } }, event: { listen: async () => () => {} } };
      localStorage.setItem('officekit.intro.seen_v1', 'true');
      // Every change on the page, every file picker and every copy counts as an answer to a press.
      window.__n = 0; const HTML = HTMLInputElement.prototype.click; HTMLInputElement.prototype.click = function () { if (this.type === 'file') window.__n++; return HTML.call(this); };
      document.addEventListener('DOMContentLoaded', () => new MutationObserver(all => { for (const m of all) { const e = m.target.nodeType === 1 ? m.target : m.target.parentElement; if (!e || e.closest('.nl-tip,[data-live]') || m.type === 'attributes' && ['style', 'data-pressed'].includes(m.attributeName) && !e.closest('#v-tool')) continue; window.__n++; } }).observe(document.documentElement, { childList: true, subtree: true, characterData: true, attributes: true }));
    });
    await routeAuthenticatedApi(page);
    await page.route(u => NEVER.test(u.pathname), r => r.fulfill({ status: 503, json: { detail: 'Not in the sweep.' } }));
    const png = () => LOOK ? readFile(path.join(dir, 'photo.jpg')).then(buffer => ({ name: 'photo.jpg', mimeType: 'image/jpeg', buffer })) : picture(page).then(b => ({ name: 'photo.png', mimeType: 'image/png', buffer: Buffer.from(b, 'base64') }));
    await page.exposeFunction('__pick', async () => { const r = await request.post(`${API}/api/file-selections`, { headers: GRANT, data: { paths: [dir], access: 'read' } }); return r.ok() ? r.json() : null; });

    const go = async () => { await page.goto('/', { waitUntil: 'domcontentloaded', timeout: 20_000 }).catch(() => page.goto('/', { waitUntil: 'domcontentloaded', timeout: 20_000 })); await page.waitForFunction(() => document.querySelector('#v-start.on, #v-start') && document.querySelector('.tbar [data-nav="tools"]')); await page.waitForTimeout(250);
      await page.evaluate(id => { const b = Object.assign(document.createElement('button'), { hidden: true }); b.dataset.tool = id; document.querySelector('#win').append(b); b.click(); b.remove(); }, tool.id); await page.waitForTimeout(500); };
    const answerPicker = async fc => { const el = await fc.element(), accept = String(await el.getAttribute('accept') || ''), many = fc.isMultiple(), at = n => path.join(dir, n);
      if (await el.getAttribute('webkitdirectory') !== null) return;
      const files = /image/.test(accept) || (/png|jpe?g/i.test(accept) && !/pdf/i.test(accept)) || (!accept && tool.c.includes('Image')) ? [await png(), ...(many ? [{ ...await png(), name: 'photo-2.png' }] : [])]
        : /audio|mp3|wav|video/.test(accept) ? [at('tone.mp3')] : /csv|xls/.test(accept) ? [at('sales.csv')] : /\.md|html|docx/.test(accept) ? [at('notes.md')] : /json/.test(accept) && !/pdf/i.test(accept) ? [at('data.json')]
        : tool.id === 'pdf_unlock' ? [at('locked.pdf')] : [at('report.pdf'), ...(many ? [at('second.pdf')] : [])];
      await fc.setFiles(files).catch(e => note('picker', last, e.message)); };
    page.on('filechooser', fc => { answerPicker(fc).catch(() => {}); });
    const settle = async (limit = 25_000) => { const t0 = Date.now(); await page.waitForTimeout(250); while (Date.now() - t0 < limit) { const busy = await page.evaluate(() => [...document.querySelectorAll('#abar .spin, #v-tool .wk, #v-tool .job, #v-tool [aria-busy="true"]')].some(e => e.getClientRects().length)); if (!busy) return true; await page.waitForTimeout(300); } return false; };
    // What a person sees wrong without pressing anything.
    const look = async when => { const bad = await page.evaluate(() => { const out = [], win = document.querySelector('#win'), s = document.querySelector('#scroll'), vis = e => { const r = e.getBoundingClientRect(), c = getComputedStyle(e); if (e.closest('details:not([open])') && !e.closest('summary') || document.querySelector('dialog[open]') && !e.closest('dialog')) return false; return r.width > 2 && r.height > 2 && c.visibility !== 'hidden' && +c.opacity > .05; };
      const name = e => `${e.tagName.toLowerCase()}${e.id ? '#' + e.id : ''}.${String(e.className && e.className.baseVal === undefined ? e.className : '').split(' ')[0]} “${(e.textContent || e.value || '').trim().slice(0, 50)}”`;
      if (s.scrollWidth > s.clientWidth + 1) out.push(['runs off the side', `${s.scrollWidth - s.clientWidth}px`]);
      const buttons = [...document.querySelectorAll('#v-tool .btn, #abar .btn')].filter(vis).length; if (buttons > 3 && !win.classList.contains('editing')) out.push(['more than 3 buttons', String(buttons)]);
      const text = document.querySelector('#v-tool')?.innerText || '', odd = /\b(undefined|NaN|\[object \w+\]|null)\b/.exec(text); if (odd && !document.querySelector('#v-tool textarea, #v-tool pre')) out.push(['odd words', text.slice(Math.max(0, odd.index - 40), odd.index + 40)]);
      for (const e of document.querySelectorAll('#v-tool :is(b,span,p,label,button,h1,h2,a,td,th), #abar :is(span,button)')) { if (!vis(e) || e.children.length > 3) continue; const c = getComputedStyle(e);
        const box = e.getBoundingClientRect(); if (box.width < 90 && box.height > 90 && / /.test((e.innerText || '').trim()) && !e.matches('button,textarea')) out.push(['squeezed into a thin column', name(e)]);
        if (e.scrollWidth > e.clientWidth + 2 && e.clientWidth > 0 && c.overflowX !== 'visible' && c.textOverflow !== 'ellipsis' && c.display !== 'inline') out.push(['cut off', name(e)]);
        if (c.textOverflow === 'ellipsis' && e.scrollWidth > e.clientWidth + 2 && !e.title && !e.closest('[title]')) out.push(['shortened with no way to read it', name(e)]); }
      const hit = [...document.querySelectorAll('#v-tool :is(button,input:not([type=hidden]),select,textarea,a.link,[role=button],[role=checkbox],[role=radio])')].filter(vis).filter(e => !e.disabled), box = s.getBoundingClientRect();
      for (const e of hit) { const r = e.getBoundingClientRect(), x = r.left + r.width / 2, y = r.top + r.height / 2; if (r.height < 12 || y < box.top + 4 || y > box.bottom - 90 || x < 0 || x > innerWidth) continue; const t = document.elementFromPoint(x, y);
        if (t && !e.contains(t) && !t.contains(e) && !t.closest('#abar,label,.nl-tip,.toast,#scrim,#sheet,#pal') && !/^(Copied|Saved)/.test((t.textContent || '').trim()) && getComputedStyle(e).opacity > .1 && !e.closest('[inert]')) out.push(['covered', `${name(e)} by ${name(t)}`]); }
      return out; }); for (const [k, w] of bad) note(k, w, when); };
    const feed = async () => { last = 'giving it something to work on';
      for (let i = 0; i < 3; i++) { const c = page.locator('#v-tool .drop :is(button,a):visible').first(); if (!await c.count()) break; await c.click({ timeout: 2000 }).catch(() => {}); await page.waitForTimeout(700); }
      for (const t of await page.locator('#v-tool textarea:visible').all()) if (!await t.inputValue().catch(() => 'x')) await t.fill(/json|devtools/.test(tool.id) ? '{"b":1,"a":[2,3]}' : 'Hello from Asha, asha@example.com\nSecond line, +91 98200 12345\nHello from Asha', { timeout: 1500 }).catch(() => {});
      for (const t of await page.locator('#v-tool input[type=password]:visible').all()) await t.fill('Quiet-river-42', { timeout: 1500 }).catch(() => {});
      await settle(12_000); };
    const run = async () => { const act = page.locator('#b-act:visible'); if (!await act.count() || await act.isDisabled()) { const s = await page.locator('#status').innerText().catch(() => ''); if (await act.count()) note('main action off', await act.innerText(), s); return; }
      last = `main action “${(await act.innerText()).trim()}”`; await act.click({ timeout: 3000 }).catch(e => note('main action can’t be pressed', last, e.message)); if (!await settle()) note('never ends', last, await page.locator('#status').innerText().catch(() => ''));
      if (await page.locator('#status.bad, #v-tool [role=alert]:visible, #v-tool .errline:visible').count()) note('main action failed', last, (await page.locator('#status').innerText().catch(() => '')) + ' | ' + (await page.locator('#v-tool [role=alert]:visible, #v-tool .errline:visible').allInnerTexts()).join(' | ')); };

    await go(); if (await page.evaluate(() => document.querySelector('#win').dataset.view) !== 'tool') { note('did not open', tool.id, await page.evaluate(() => document.querySelector('#win').dataset.view)); }
    else {
      await look('empty'); await feed(); await look('with something in it');
      const shoot = n => LOOK ? page.screenshot({ path: path.join(OUT, `${tool.id}-${n}.png`) }) : null;
      await shoot(1); await run(); await look('after the main action'); await shoot(2);
      if (LOOK) { await writeFile(path.join(OUT, `${tool.id}.json`), JSON.stringify(found, null, 1)); return; }
      const size = page.viewportSize();
      for (const [w, h] of [[960, 640], [3440, 1300], [1728, 1050]]) { await page.setViewportSize({ width: w, height: h }); await page.waitForTimeout(350); await look(`at ${w} by ${h}`); await page.screenshot({ path: path.join(OUT, `${tool.id}-${w}.png`) }); }
      await page.setViewportSize(size); await page.waitForTimeout(250);
      const SEL = ':is(#v-tool,#abar) :is(button,select,summary,a.link,a[data-tact],[role=button],[role=checkbox],[role=radio],[role=switch],[role=tab],input[type=checkbox],input[type=radio],input[type=range])';
      const pressed = new Set(), t0 = Date.now(); let lost = 0;
      while (pressed.size < 45 && Date.now() - t0 < 85_000) {
        const next = await page.evaluate(([sel, done]) => { document.querySelectorAll('[data-sweep]').forEach(e => e.removeAttribute('data-sweep')); const seen = new Set(done);
          for (const e of document.querySelectorAll(sel)) { const r = e.getBoundingClientRect(), c = getComputedStyle(e); if (r.width < 3 || r.height < 3 || c.visibility === 'hidden' || e.disabled || e.getAttribute('aria-disabled') === 'true' || e.closest('[inert],.proto-only') || e.closest('details:not([open])') && !e.closest('summary')) continue;
            const label = (e.getAttribute('aria-label') || e.title || e.innerText || e.closest('label')?.innerText || e.id || '').trim().replace(/\s+/g, ' ').replace(/\d+/g, '#').slice(0, 60), key = `${e.tagName.toLowerCase()} ${e.closest('#abar') ? 'bar ' : ''}${label || e.className}`;
            if (seen.has(key)) continue; e.setAttribute('data-sweep', '1'); return { key, tag: e.tagName, type: e.type || '', on: e.getAttribute('aria-pressed') === 'true' || e.getAttribute('aria-selected') === 'true' || (e.getAttribute('role') === 'radio' && e.getAttribute('aria-checked') === 'true') || (e.type === 'radio' && e.checked), ext: /↗|Report bug/.test(e.innerText || ''), opts: e.tagName === 'SELECT' ? [...e.options].filter(o => !o.disabled && !o.selected).map(o => o.value) : [] }; } return null; }, [SEL, [...pressed]]);
        if (!next) break; pressed.add(next.key); if (next.ext || /(Copied|Saved)$/.test(next.key)) continue; last = next.key;
        const el = page.locator('[data-sweep]').first(), before = await page.evaluate(() => [window.__n, window.__calls]); let went = 0; const count = () => { went++; }; page.on('request', count);
        try { if (next.tag === 'SELECT') { if (!next.opts.length) continue; await el.selectOption(next.opts[0], { timeout: 1500 }); } else if (next.type === 'range') { await el.focus(); await page.keyboard.press('ArrowRight'); } else await el.click({ timeout: 1500 }); }
        catch (e) { if (!/not attached|detached/.test(e.message)) note('can’t be pressed', next.key, /intercepts pointer events/.test(e.message) ? 'covered: ' + (/<[^>]+>[^<]*<?\/?[^>]*>? (?:from .*)?intercepts/.exec(e.message) || [''])[0] : e.message.split('\n')[0]); continue; }
        finally { page.off('request', count); }
        await page.waitForTimeout(280); const after = await page.evaluate(() => [window.__n, window.__calls]).catch(() => null);
        if (after && after[0] - before[0] <= 1 && after[1] === before[1] && !went && !next.on) note('does nothing', next.key);
        if (!await settle(15_000)) note('never ends', next.key);
        await look(`after ${next.key}`);
        if (await page.locator('#sheet.on,#pal.on,dialog[open]').count()) { await page.keyboard.press('Escape'); await page.waitForTimeout(350); if (await page.locator('#sheet.on,#pal.on,dialog[open]').count()) note('Esc does not close it', next.key); }
        const lostIt = await page.evaluate(id => { const w = document.querySelector('#win'); return w.dataset.view !== 'tool' || !!document.querySelector('#sheet.on,#pal.on,dialog[open]'); }, tool.id);
        const emptied = !lostIt && await page.locator('#v-tool .drop:visible').count() && !await page.locator('#v-tool :is(.frow,.fi-fbar,.rcard):visible').count();
        if ((lostIt || emptied) && lost++ < 8) { await go(); await feed(); }
      }
      await writeFile(path.join(OUT, `${tool.id}.keys.txt`), [...pressed].join('\n'));
    }
    await writeFile(path.join(OUT, `${tool.id}.json`), JSON.stringify(found, null, 1));
    for (const f of found) await appendFile(path.join(OUT, 'all.tsv'), `${tool.id}\t${f.kind}\t${f.what}\t${f.more.replace(/\s+/g, ' ')}\n`);
    expect(errors).toEqual([]);
  });
}
