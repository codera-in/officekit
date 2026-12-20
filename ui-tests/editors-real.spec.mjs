import { expect, test } from '@playwright/test';
import { buttonCount, openApp, rec, serveCatalogue } from './catalogue-real.mjs';

// Editors on a stubbed API (plan 2026-12-20-redesign-phase-d2b-editors): the Markdown editor, the Spreadsheet & Data
// Converter and the Clipboard & Snippets Studio send 1.0.190's requests, show its answers and messages, and Copy, Save and
// Download hold the real result.
const TOOLS = [rec('markdown_editor', 'Markdown editor', 'Developer & network'), rec('data_converter', 'Spreadsheet & Data Converter', 'Developer & network'),
  rec('data_clean_explore', 'Clean & explore a table', 'Developer & network'), rec('clipboard_manager', 'Clipboard & Snippets Studio', 'Developer & network')];

// A native shell: every invoke is logged; listeners are kept so a test can fire Quit.
async function shell(page, lic) {
  await page.addInitScript(lic => {
    Object.assign(window, { __lic: lic, __calls: [], __listeners: {}, __pasteFails: false });
    const exempt = new Set(['license_state', 'license_status', 'officekit_quit', 'result_copy_text', 'result_save', 'external_link_open']);
    window.__TAURI__ = {
      core: { invoke: async (cmd, args) => {
        window.__calls.push({ command: cmd, args: args === undefined ? null : JSON.parse(JSON.stringify(args)) });
        if (cmd === 'license_state') return window.__lic;
        if (cmd === 'license_status') return { device_slots_used: 1, device_slots_allowed: 3 };
        if (!exempt.has(cmd) && window.__lic !== 'active') throw 'license_required';
        if (cmd === 'officekit_api_token') return '0123456789abcdef0123456789abcdef';
        if (cmd === 'officekit_api_origin') return 'http://127.0.0.1:8000';
        if (cmd === 'result_save') return { state: 'saved', name: args.suggestedName };
        if (cmd === 'dictation_paste_text' && window.__pasteFails) throw 'accessibility';
        return null;
      } },
      event: { listen: async (name, fn) => { window.__listeners[name] = fn; return () => {}; }, emit: async () => {} },
    };
  }, lic);
}
export async function start(page, { lic = 'active', routes = {}, tool } = {}) {
  await shell(page, lic);
  await serveCatalogue(page, { tools: TOOLS.filter(t => t.id === tool) });
  const posts = [];
  for (const [path, answer] of Object.entries(routes)) {
    await page.route(`**${path}`, async route => {
      const req = route.request(), url = new URL(req.url());
      let body = null; try { body = req.postDataJSON(); } catch { body = req.postData(); }
      posts.push({ path, method: req.method(), url: url.pathname + url.search, body, raw: req.postDataBuffer() });
      const a = typeof answer === 'function' ? await answer(body, posts.filter(p => p.path === path).length, req) : answer;
      if (a === 'down') return route.abort();
      return route.fulfill(a && typeof a.status === 'number' ? a : { json: a });
    });
  }
  const problems = await openApp(page);
  return { posts, problems };
}
export const open = async (page, id) => {
  await page.locator('.ni[data-nav="tools"]').click();
  await page.locator(`#v-tools .tl[data-tool="${id}"]`).first().click();
  await expect(page.locator('#v-tool')).toBeVisible();
};
export const calls = (page, cmd) => page.evaluate(c => window.__calls.filter(x => x.command === c).map(x => x.args), cmd);
const saved = async page => (await calls(page, 'result_save')).map(a => ({ name: a.suggestedName, text: Buffer.from(a.base64Data, 'base64').toString('utf8') }));
const sleep = ms => new Promise(r => setTimeout(r, ms));

/* ── Markdown editor ── */
const RENDER = md => ({ html: `<h1>${md.length}</h1>`, outline: [{ level: 1, text: 'Notes', line: 1, anchor: 'notes' }, { level: 2, text: 'Next', line: 3, anchor: 'next' }],
  words: 3, reading_minutes: 1, blocks: [{ type: 'heading', level: 1, anchor: 'notes', spans: [{ type: 'text', text: 'Notes' }] },
    { type: 'paragraph', spans: [{ type: 'text', text: '<script>x()</script> see ' }, { type: 'link', href: 'https://example.com', children: [{ type: 'text', text: 'site' }] }] },
    { type: 'image', alt: 'chart' }] });

test('Markdown: the draft renders through the API, textContent only, the latest answer wins; Copy holds the draft or the HTML', async ({ page }) => {
  const { posts, problems } = await start(page, { tool: 'markdown_editor', routes: { '/api/developer/markdown-renderings': async (b, n) => { if (n === 1) await sleep(700); return RENDER(b.markdown); } } });
  await open(page, 'markdown_editor');
  await page.locator('#dvm-in').fill('# Notes');
  await sleep(300);
  await page.locator('#dvm-in').fill('# Notes\n\n## Next');
  await expect(page.locator('#dvm-out .dv-md h1')).toHaveText('Notes');
  await expect(page.locator('#dvm-out .dv-md p').first()).toHaveText('<script>x()</script> see site');
  await expect(page.locator('#dvm-out script')).toHaveCount(0);
  await expect(page.locator('#dvm-out .ok-md-link')).toHaveAttribute('title', '⌘-click to open https://example.com');
  await expect(page.locator('#dvm-out .ok-md-image')).toHaveText('[Image: chart]');
  await expect(page.locator('#dvm-fbar')).toContainText('3 words · 1 min read');
  await sleep(800);
  await expect(page.locator('#dvm-out .dv-md h1')).toHaveText('Notes');
  expect(posts.at(-1).body).toEqual({ markdown: '# Notes\n\n## Next' });
  await page.locator('#dvm-out .ok-md-link').click({ modifiers: ['Meta'] });
  await expect.poll(() => calls(page, 'external_link_open')).toEqual([{ url: 'https://example.com' }]);
  await page.locator('#b-copy').click();
  await page.locator('[data-dvm-pane="HTML"]').click();
  await expect(page.locator('#dvm-html-out')).toHaveText('<h1>16</h1>');
  await page.locator('#b-copy').click();
  await expect.poll(() => calls(page, 'result_copy_text')).toEqual([{ text: '# Notes\n\n## Next' }, { text: '<h1>16</h1>' }]);
  await page.locator('[data-dvm-pane="Outline"]').click();
  await expect(page.locator('#dvm-out [data-dvm-line]')).toHaveText(['NotesH1', 'NextH2']);
  expect(await buttonCount(page)).toBeLessThanOrEqual(3);
  expect(problems).toEqual([]);
});

test('Markdown: a refused or unreachable render shows the 1.0.190 message; over 1 MiB is not sent', async ({ page }) => {
  const { posts } = await start(page, { tool: 'markdown_editor', routes: { '/api/developer/markdown-renderings': (b, n) => (n === 1 ? { status: 422, json: { detail: 'x' } } : 'down') } });
  await open(page, 'markdown_editor');
  await page.locator('#dvm-in').fill('# A');
  await expect(page.locator('#dvm-out .errline')).toContainText('Markdown input is invalid or exceeds supported limits.');
  await page.locator('#dvm-in').fill('# B');
  await expect(page.locator('#dvm-out .errline')).toContainText('OfficeKit could not reach');
  await page.locator('#dvm-in').evaluate(a => { a.value = 'x'.repeat(1048577); a.dispatchEvent(new Event('input')); });
  await expect(page.locator('#dvm-out')).toContainText('The preview stops at 1 MiB of text.');
  expect(posts.length).toBe(2);
});

test('Markdown: Open file checks type, size and UTF-8, asks before replacing a draft, and Save .md marks it saved; Quit asks only while unsaved', async ({ page }) => {
  await start(page, { tool: 'markdown_editor', routes: { '/api/developer/markdown-renderings': b => RENDER(b.markdown) } });
  await open(page, 'markdown_editor');
  const choose = async (name, buffer) => { const fc = page.waitForEvent('filechooser'); await page.locator('#dvm-fbar [data-dvm="open"]').click(); await (await fc).setFiles({ name, mimeType: 'text/plain', buffer }); };
  await choose('notes.pdf', Buffer.from('x'));
  await expect(page.locator('#status')).toHaveText('Choose a .md, .markdown or .txt file.');
  await choose('big.md', Buffer.alloc(4 * 1024 * 1024 + 1, 97));
  await expect(page.locator('#status')).toHaveText('Choose a file up to 4 MiB.');
  await choose('bad.md', Buffer.from([0xff, 0xfe, 0x41]));
  await expect(page.locator('#status')).toHaveText('The file could not be read as UTF-8 text.');
  await choose('notes.md', Buffer.from('\uFEFF# Notes\n'));
  await expect(page.locator('#dvm-in')).toHaveValue('# Notes\n');
  await expect(page.locator('#dvm-fbar b')).toHaveText('notes.md');
  await expect(page.locator('#dvm-fbar .dv-dot')).toHaveCount(0);
  await expect(page.locator('#status')).toHaveText('Opened notes.md.');
  await page.locator('#dvm-in').fill('# Notes\nmore');
  await expect(page.locator('#dvm-fbar .dv-dot')).toHaveCount(1);
  // Quit asks while the draft is unsaved (officekitQuitWarning).
  await page.evaluate(() => window.__listeners['quick-access']({ payload: { action: 'quit' } }));
  await expect(page.locator('#sheet')).toContainText('The Markdown draft has changes that are not saved.');
  await page.locator('#ok-qcancel').click();
  expect(await calls(page, 'officekit_quit')).toEqual([]);
  // Opening another file asks first; Cancel keeps the draft.
  await choose('other.md', Buffer.from('# Other'));
  await expect(page.locator('#sheet')).toContainText('Replace the draft?');
  await page.locator('#sheet [data-act="close"]').click();
  await expect(page.locator('#dvm-in')).toHaveValue('# Notes\nmore');
  await page.locator('#b-act').click();
  await expect.poll(() => saved(page)).toEqual([{ name: 'notes.md', text: '# Notes\nmore' }]);
  await expect(page.locator('#dvm-fbar .dv-dot')).toHaveCount(0);
  await page.evaluate(() => window.__listeners['quick-access']({ payload: { action: 'quit' } }));
  await expect.poll(() => calls(page, 'officekit_quit').then(c => c.length)).toBe(1);
});

test('Markdown: Paste HTML converts through the API; Insert table of contents sends the cursor and levels', async ({ page }) => {
  const { posts } = await start(page, { tool: 'markdown_editor', routes: {
    '/api/developer/markdown-renderings': b => RENDER(b.markdown),
    '/api/developer/markdown-conversions': { markdown: '# Team\n\nRead **this**.\n', removed: { scripts: 1, styles: 2, forms: 0, comments: 0 } },
    '/api/developer/markdown-tocs': { markdown: '# Team\n\n- [Team](#team)\n\nRead **this**.\n', action: 'inserted' } } });
  await open(page, 'markdown_editor');
  await page.locator('[data-dvm-mode="Paste HTML"]').click();
  await page.locator('#dvm-html').fill('<h1>Team</h1><script>x()</script>');
  await page.locator('[data-dvm="use"]').click();
  await expect(page.locator('#dvm-in')).toHaveValue('# Team\n\nRead **this**.\n');
  await expect(page.locator('#status')).toHaveText('Converted. Removed 1 script, 2 styles.');
  expect(posts.find(p => p.path.endsWith('conversions')).body).toEqual({ html: '<h1>Team</h1><script>x()</script>' });
  await page.locator('[data-dvm-pane="Outline"]').click();
  await page.locator('#dvm-out select').selectOption('Levels 2 to 4');
  await page.locator('#dvm-in').evaluate(a => a.setSelectionRange(8, 8));
  await page.locator('#dvm-toc').click();
  await expect(page.locator('#status')).toHaveText('Table of contents inserted.');
  expect(posts.find(p => p.path.endsWith('tocs')).body).toEqual({ markdown: '# Team\n\nRead **this**.\n', cursor: 8, levels: '2-4' });
  await expect(page.locator('#dvm-in')).toHaveValue(/\[Team\]\(#team\)/);
});

test('Markdown: Download saves the API\'s full HTML page or the Documents to PDF answer', async ({ page }) => {
  const pdf = Buffer.from('%PDF-1.4\n%%EOF\n');
  const { posts } = await start(page, { tool: 'markdown_editor', routes: {
    '/api/developer/markdown-renderings': b => ({ ...RENDER(b.markdown), html: b.full_page ? '<!DOCTYPE html><title>Report</title>' : '<h1>x</h1>' }),
    '/api/pdf/document-pdfs': { status: 200, headers: { 'content-type': 'application/pdf', 'content-length': String(pdf.length) }, body: pdf } } });
  await open(page, 'markdown_editor');
  await page.locator('#dvm-in').fill('# Report');
  await page.locator('#b-dl').click();
  await page.locator('#dvdl-name').fill('Report');
  await page.locator('#dvdl-go').click();
  await expect.poll(async () => (await saved(page)).map(s => s.name)).toEqual(['Report.html']);
  expect((await saved(page))[0].text).toBe('<!DOCTYPE html><title>Report</title>');
  expect(posts.filter(p => p.path.endsWith('renderings')).at(-1).body).toEqual({ markdown: '# Report', full_page: true, title: 'Report' });
  await page.locator('#b-dl').click();
  await page.locator('[data-dvdl="PDF"]').click();
  await page.locator('#sheet select').first().selectOption('US Letter');
  // Each Download starts from the draft's own name, as 1.0.190's dialog did.
  await expect(page.locator('#dvdl-name')).toHaveValue('Untitled');
  await page.locator('#dvdl-name').fill('Report');
  await page.locator('#dvdl-go').click();
  await expect.poll(async () => (await saved(page)).map(s => s.name)).toEqual(['Report.html', 'Report.pdf']);
  const form = posts.find(p => p.path.endsWith('document-pdfs')).raw.toString();
  expect(form).toContain('name="text"\r\n\r\n# Report');
  expect(form).toContain('"page":"letter","margin_mm":20,"font_size":11,"page_numbers":true,"toc":false,"title":"Report"');
});
