import { goTool } from './go-tool.mjs';
import { expect, test } from '@playwright/test';
import { buttonCount, openApp, rec, serveCatalogue } from './catalogue-real.mjs';

// Editors on a stubbed API (plan 2026-12-20-redesign-phase-d2b-editors): the Markdown editor, the Spreadsheet & Data
// Converter and the Clipboard & Snippets Studio send 1.0.190's requests, show its answers and messages, and Copy, Save and
// Download hold the real result.
const TOOLS = [rec('markdown_editor', 'Markdown editor', 'Developer & network'), rec('data_converter', 'Spreadsheet & Data Converter', 'Developer & network'),
  rec('html_to_markdown', 'HTML to Markdown', 'Developer & network'), rec('markdown_toc', 'Table of contents', 'Developer & network'), rec('data_duplicates', 'Find duplicate rows', 'Developer & network'),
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
  await goTool(page, id);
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

test('Markdown: a refused or unreachable render shows the 1.0.190 message; over 1 MB is not sent', async ({ page }) => {
  const { posts } = await start(page, { tool: 'markdown_editor', routes: { '/api/developer/markdown-renderings': (b, n) => (n === 1 ? { status: 422, json: { detail: 'x' } } : 'down') } });
  await open(page, 'markdown_editor');
  await page.locator('#dvm-in').fill('# A');
  await expect(page.locator('#dvm-out .errline')).toContainText('Markdown input is invalid or exceeds supported limits.');
  await page.locator('#dvm-in').fill('# B');
  await expect(page.locator('#dvm-out .errline')).toContainText('OfficeKit could not reach');
  await page.locator('#dvm-in').evaluate(a => { a.value = 'x'.repeat(1048577); a.dispatchEvent(new Event('input')); });
  await expect(page.locator('#dvm-out')).toContainText('The preview stops at 1 MB of text.');
  expect(posts.length).toBe(2);
});

test('Markdown: Open file checks type, size and UTF-8, asks before replacing a draft, and Save .md marks it saved; Quit asks only while unsaved', async ({ page }) => {
  await start(page, { tool: 'markdown_editor', routes: { '/api/developer/markdown-renderings': b => RENDER(b.markdown) } });
  await open(page, 'markdown_editor');
  const choose = async (name, buffer) => { const fc = page.waitForEvent('filechooser'); await page.locator('#dvm-fbar [data-dvm="open"]').click(); await (await fc).setFiles({ name, mimeType: 'text/plain', buffer }); };
  await choose('notes.pdf', Buffer.from('x'));
  await expect(page.locator('#status')).toHaveText('Choose a .md, .markdown or .txt file.');
  await choose('big.md', Buffer.alloc(4 * 1024 * 1024 + 1, 97));
  await expect(page.locator('#status')).toHaveText('Choose a file up to 4 MB.');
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

test('HTML to Markdown converts as HTML is pasted, and Copy and Save hold the Markdown beside it; the draft is untouched', async ({ page }) => {
  await start(page, { tool: 'html_to_markdown', routes: { '/api/developer/markdown-conversions': b => ({ markdown: `md of ${b.html}\n`, removed: { scripts: 1, styles: 0 } }) } });
  await open(page, 'html_to_markdown');
  await expect(page.locator('#b-act')).toBeDisabled();
  await page.locator('#dvm-html').fill('<b>x</b>');
  await expect(page.locator('#dvm-md-out')).toHaveText('md of <b>x</b>');
  await expect(page.locator('#status')).toHaveText('Converted. Removed 1 script.');
  await page.getByRole('button', { name: 'Copy Markdown' }).click();
  await expect.poll(() => calls(page, 'result_copy_text')).toEqual([{ text: 'md of <b>x</b>\n' }]);
  await page.locator('#b-act').click();
  await expect.poll(() => saved(page)).toEqual([{ name: 'converted.md', text: 'md of <b>x</b>\n' }]);
  await page.locator('[data-dvm-mode="Write Markdown"]').click();
  await expect(page.locator('#dvm-in')).toHaveValue('');
});

test('Table of contents: the list is shown first, its button waits for headings, and it goes under the title', async ({ page }) => {
  const { posts } = await start(page, { tool: 'markdown_toc', routes: {
    '/api/developer/markdown-renderings': b => ({ ...RENDER(b.markdown), outline: b.markdown.includes('#') ? RENDER('').outline : [] }),
    '/api/developer/markdown-tocs': { markdown: '# Notes\n<!-- toc -->\n- [Next](#next)\n<!-- /toc -->\n## Next', action: 'inserted' } } });
  await open(page, 'markdown_toc');
  const act = page.locator('#b-act');
  await expect(act).toHaveText(/Insert table of contents/); await expect(act).toBeDisabled();
  await page.locator('#dvm-in').fill('plain');
  await expect(act).toBeDisabled();
  await page.locator('#dvm-in').fill('# Notes\n\n## Next');
  await expect(page.locator('.dv-toc li')).toHaveText(['Next']);
  await expect(act).toBeEnabled();
  await act.click();
  await expect(page.locator('#dvm-in')).toHaveValue(/\[Next\]\(#next\)/);
  expect(posts.find(p => p.path.endsWith('tocs')).body).toEqual({ markdown: '# Notes\n\n## Next', cursor: 8, levels: '2-3' });
  await expect(act).toHaveText(/Save \.md/);
  expect(await buttonCount(page)).toBeLessThanOrEqual(3);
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

test('Markdown on a locked Mac: the web page downloads; only the PDF asks to activate, and the draft stays', async ({ page }) => {
  const { posts } = await start(page, { tool: 'markdown_editor', lic: 'locked', routes: {
    '/api/developer/markdown-renderings': b => ({ ...RENDER(b.markdown), html: b.full_page ? '<!DOCTYPE html><title>Report</title>' : '<h1>x</h1>' }),
    '/api/pdf/document-pdfs': { status: 403, json: { error: { code: 'license_required' } } } } });
  await open(page, 'markdown_editor');
  await page.locator('#dvm-in').fill('# Report');
  await page.locator('#b-dl').click();
  await page.locator('#dvdl-go').click();
  await expect.poll(async () => (await saved(page)).length).toBe(1);
  await expect(page.locator('#v-activate')).toBeHidden();
  await page.locator('#b-dl').click();
  await page.locator('[data-dvdl="PDF"]').click();
  await page.locator('#dvdl-go').click();
  await expect(page.locator('#v-activate')).toBeVisible();
  expect(posts.some(p => p.path === '/api/pdf/document-pdfs')).toBe(false);
  await page.locator('.ni[data-nav="tools"]').click();
  await open(page, 'markdown_editor');
  await expect(page.locator('#dvm-in')).toHaveValue('# Report');
});

/* ── Spreadsheet & Data Converter ── */
const CSV = 'name,city,amount\nAda,London,10\nBo,Leeds,\n';
const form = p => p.raw.toString();
const field = (p, name) => (form(p).match(new RegExp(`name="${name}"(?:; filename="([^"]*)")?\\r\\n(?:Content-Type: [^\\r]*\\r\\n)?\\r\\n([\\s\\S]*?)\\r\\n--`)) || []).slice(1);

test('Convert: pasted text posts the 1.0.190 form; the latest answer wins; Copy and Download hold the answer', async ({ page }) => {
  const { posts, problems } = await start(page, { tool: 'data_converter', routes: { '/api/convert/data': async (b, n, req) => {
    const target = field({ raw: req.postDataBuffer() }, 'target_format')[1];
    if (n === 1) await sleep(700);
    if (target === 'tsv') return { status: 200, body: 'name\tcity\nAda\tLondon\n' };
    if (target === 'xlsx') return { status: 200, body: Buffer.alloc(3000, 1) };
    if (target === 'csv') return { status: 200, body: 'name,city\nAda,London\n' };
    return { status: 200, body: `[{"n":${n}}]` };
  } } });
  await open(page, 'data_converter');
  await page.locator('#dc-in').fill('name\nA');
  await sleep(300);
  await page.locator('#dc-in').fill(CSV);
  await expect(page.locator('#dc-prev pre')).toHaveText('[{"n":2}]');
  await sleep(700);
  await expect(page.locator('#dc-prev pre')).toHaveText('[{"n":2}]');
  await expect(page.locator('#dc-det')).toHaveText('CSV detected');
  await expect(page.locator('#dc-badge')).toHaveText('JSON');
  const last = posts.at(-1);
  expect(field(last, 'target_format')[1]).toBe('json');
  // WebKit hides a Blob part's bytes from request interception; the real-backend spec checks the file reaches the API.
  expect(field(last, 'file')[0]).toBe('pasted.csv');
  await expect(page.locator('[data-dcsel="to"] option', { hasText: /^CSV$/ })).toBeDisabled();
  await page.locator('#b-dl').click();
  await page.locator('#b-act').click();
  await expect.poll(() => calls(page, 'result_copy_text')).toEqual([{ text: '[{"n":2}]' }]);
  await expect.poll(() => saved(page)).toEqual([{ name: 'converted.json', text: '[{"n":2}]' }]);
  await page.locator('[data-dcsel="to"]').selectOption('TSV');
  await expect(page.locator('#dc-prev table tbody tr')).toHaveCount(1);
  await page.locator('[data-dcsel="to"]').selectOption('Excel');
  await expect(page.locator('#dc-prev')).toContainText('Excel workbook · 3,000 bytes. The table it holds:');
  await expect(page.locator('#b-dl')).toBeDisabled();
  await expect(page.locator('#b-act')).toHaveText(/Download \.xlsx/);
  expect(await buttonCount(page)).toBeLessThanOrEqual(3);
  expect(problems).toEqual([]);
});

test('Convert: a refusal shows the API\'s detail; an unreachable API its own message', async ({ page }) => {
  await start(page, { tool: 'data_converter', routes: { '/api/convert/data': (b, n) => (n === 1 ? { status: 422, json: { detail: 'The table has duplicate column names.' } } : 'down') } });
  await open(page, 'data_converter');
  await page.locator('#dc-in').fill('a,a\n1,2\n');
  await expect(page.locator('#dc-prev .errline')).toHaveText('The table has duplicate column names.');
  await expect(page.locator('#status')).toHaveText('✕ Check the input and the From menu');
  await expect(page.locator('#b-act')).toBeDisabled();
  await page.locator('#dc-in').fill('a,b\n1,2\n');
  await expect(page.locator('#dc-prev .errline')).toContainText('OfficeKit could not reach its local service.');
});

test('Convert: a chosen workbook lists its worksheets and converts the chosen one', async ({ page }) => {
  const { posts } = await start(page, { tool: 'data_converter', routes: { '/api/convert/data/sheets': { sheets: ['Budget', 'Notes'] }, '/api/convert/data': { status: 200, body: '[]' } } });
  await open(page, 'data_converter');
  const fc = page.waitForEvent('filechooser');
  await page.locator('[data-dc="choose"]').click();
  await (await fc).setFiles({ name: 'team-budget.xlsx', mimeType: 'application/octet-stream', buffer: Buffer.from('PK\u0003\u0004') });
  await expect(page.locator('[data-dcsel="sheet"]')).toHaveValue('Budget');
  await expect(page.locator('#dc-det')).toHaveText('XLSX file');
  await expect.poll(() => posts.filter(p => p.path === '/api/convert/data').length).toBe(1);
  expect(field(posts.find(p => p.path === '/api/convert/data'), 'sheet_name')[1]).toBe('Budget');
  await page.locator('[data-dcsel="sheet"]').selectOption('Notes');
  await expect.poll(() => posts.filter(p => p.path === '/api/convert/data').length).toBe(2);
  expect(field(posts.filter(p => p.path === '/api/convert/data')[1], 'sheet_name')[1]).toBe('Notes');
  await page.locator('#b-act').click();
  await expect.poll(async () => (await saved(page)).map(s => s.name)).toEqual(['team-budget.json']);
});

const TABLE = { id: 't1', name: 'pasted.csv', row_count: 2, columns: [{ name: 'name', type: 'text', blank: 0, distinct: 2 }, { name: 'city', type: 'text', blank: 0, distinct: 2 }, { name: 'amount', type: 'number', blank: 1, distinct: 1 }] };
const VIEW = { columns: TABLE.columns, rows: [['Ada', 'London', '10'], ['Bo', 'Leeds', null]], row_numbers: [1, 2], total_rows: 2, matching_rows: 2, offset: 0, step_counts: [], step_failures: [], marks: { duplicates: 0, blanks: 1, rule_failures: null } };

test('Clean & explore: the table is uploaded once; the filter, sort, steps and tabs send 1.0.190\'s bodies; an expired table is opened again', async ({ page }) => {
  let expire = false;
  const { posts, problems } = await start(page, { tool: 'data_converter', routes: {
    '/api/data-tables': TABLE,
    '/api/data-tables/t1/views': b => { if (expire) { expire = false; return { status: 404, json: { detail: 'This table is no longer open.', code: 'table_expired' } }; } return { ...VIEW, step_counts: b.steps.map(() => 2) }; },
    '/api/data-tables/t1/profiles': { columns: [{ name: 'amount', type: 'number', blank: 1, distinct: 1, min: '10', max: '10', top: '10', top_count: 1, mean: '10' }] },
    '/api/data-tables/t1/rule-checks': { rules: [{ index: 0, failing: 1 }], failing_rows: [2], total_failing: 1 },
    '/api/data-tables/t1/charts': { series: [{ label: 'London', value: 1 }, { label: 'Leeds', value: 1 }], other: null },
    '/api/data-tables/t1/exports': { status: 200, body: 'name,city\nAda,London\n' },
    '/api/data-tables/t1': { status: 204, body: '' } } });
  await page.evaluate(() => localStorage.removeItem('officekit.dataWorkbench.savedRules.v1'));
  await open(page, 'data_converter');
  await page.locator('#dc-in').fill(CSV);
  await page.locator('[data-dc-mode="Clean & explore"]').click();
  await expect(page.locator('#dc-grid tbody tr')).toHaveCount(2);
  await expect(page.locator('#dc-grid tbody tr').nth(1).locator('td.dc-blank')).toHaveText('blank');
  await expect(page.locator('#status')).toHaveText('Opened. The original file is never changed.');
  expect(posts.filter(p => p.path === '/api/data-tables').length).toBe(1);
  expect(posts.find(p => p.path.endsWith('/views')).body).toEqual({ steps: [], highlight: 'none', offset: 0, limit: 500 });
  await page.locator('[data-fb="column"]').selectOption('city');
  await page.locator('[data-fbadd]').click(); // no value yet: nothing is sent, the box is focused
  await expect(page.locator('[data-fb="value"]')).toBeFocused();
  expect(posts.filter(p => p.path.endsWith('/views')).at(-1).body.filter).toBeUndefined();
  await page.locator('[data-fb="value"]').fill('London');
  await page.locator('[data-fbadd]').click();
  await expect(page.locator('.fb-chip')).toContainText('city is London');
  await expect.poll(() => posts.filter(p => p.path.endsWith('/views')).at(-1).body.filter).toEqual([{ column: 'city', op: 'eq', value: 'London' }]);
  await page.locator('[data-dc-sort="amount"]').click();
  await expect.poll(() => posts.filter(p => p.path.endsWith('/views')).at(-1).body.sort).toEqual({ column: 'amount', direction: 'asc' });
  await page.locator('[data-dc-menu="city"]').click();
  await page.locator('[data-dc-op="trim"]').click();
  await expect(page.locator('.dc-steps li')).toContainText('1. Trim spaces · city · 2 rows');
  await page.locator('[data-dc-menu="name"]').click();
  await page.locator('[data-dc-op="rename"]').click();
  await page.locator('[data-dcf="to"]').fill('city');
  await page.locator('[data-dc="addstep"]').click();
  await expect(page.locator('.dv-cform .errline')).toHaveText('Another column already has that name.');
  await page.locator('[data-dcf="to"]').fill('person');
  await page.locator('[data-dc="addstep"]').click();
  await expect.poll(() => posts.filter(p => p.path.endsWith('/views')).at(-1).body.steps).toEqual([{ op: 'trim', columns: ['city'] }, { op: 'rename', column: 'name', to: 'person' }]);
  expire = true;
  await page.locator('[data-dc-rmstep="1"]').click();
  await expect.poll(() => posts.filter(p => p.path === '/api/data-tables').length).toBe(2);
  await expect(page.locator('.dc-steps li')).toHaveCount(1);
  await page.locator('#b-act').click();
  await expect.poll(async () => (await saved(page)).map(s => s.name)).toEqual(['pasted.csv']);
  expect(posts.find(p => p.path.endsWith('/exports')).body).toEqual({ steps: [{ op: 'trim', columns: ['city'] }], target_format: 'csv', filter: [{ column: 'city', op: 'eq', value: 'London' }], sort: { column: 'amount', direction: 'asc' } });
  await page.locator('[data-dc-tab="profile"]').click();
  await expect(page.locator('.dc-wb table tbody tr')).toHaveText([/amount\s*number\s*1\s*1\s*10\s*10\s*average 10; every value is different/]);
  await page.locator('#b-dl').click();
  await expect.poll(async () => (await calls(page, 'result_copy_text')).at(-1).text).toBe('Column\tType\tBlank\tDistinct\tMin\tMax\tNotes\namount\tnumber\t1\t1\t10\t10\taverage 10; every value is different\n');
  await page.locator('[data-dc-tab="rules"]').click();
  await page.locator('[data-dc="newrule"]').click();
  await page.locator('[data-dcr="column"]').selectOption('amount');
  await page.locator('[data-dc="addrule"]').click();
  await expect(page.locator('.dc-wb')).toContainText('1 row fail at least one rule.');
  expect(posts.find(p => p.path.endsWith('/rule-checks')).body.rules).toEqual([{ column: 'amount', kind: 'required' }]);
  await page.locator('[data-dc-tab="chart"]').click();
  await expect(page.locator('#dc-chart rect')).toHaveCount(2);
  expect(posts.find(p => p.path.endsWith('/charts')).body).toEqual({ steps: [{ op: 'trim', columns: ['city'] }], kind: 'bar', group_by: 'name', value: { agg: 'sum', column: 'amount' }, filter: [{ column: 'city', op: 'eq', value: 'London' }] });
  await page.locator('[data-dcc="agg"]').selectOption('Average of');
  await expect.poll(() => posts.filter(p => p.path.endsWith('/charts')).at(-1).body.value).toEqual({ agg: 'mean', column: 'amount' });
  await page.locator('[data-dcc="format"]').selectOption('Save as SVG');
  await page.locator('#b-act').click();
  await expect.poll(async () => (await saved(page)).at(-1).name).toBe('pasted-chart.svg');
  expect((await saved(page)).at(-1).text).toMatch(/^<svg xmlns="http:\/\/www.w3.org\/2000\/svg"/);
  expect(await buttonCount(page)).toBeLessThanOrEqual(3);
  expect(problems).toEqual([]);
});

test('Duplicate rows: both rows of a pair show, the one that goes is marked, and the filled button removes it; then the file downloads as itself', async ({ page }) => {
  const pair = { ...VIEW, rows: [['Ada', 'London', '10'], ['Ada', 'London', '10']], row_numbers: [1, 4], duplicate_rows: [4], total_rows: 4, matching_rows: 2, marks: { duplicates: 1, blanks: 0, rule_failures: null } };
  const { posts } = await start(page, { tool: 'data_duplicates', routes: { '/api/data-tables': TABLE,
    '/api/data-tables/t1/views': b => b.steps.length ? { ...VIEW, duplicate_rows: [], step_counts: [1], step_failures: [0] } : pair,
    '/api/data-tables/t1/exports': { status: 200, body: 'x' } } });
  await open(page, 'data_duplicates');
  const fc = page.waitForEvent('filechooser');
  await page.locator('.drop button').click();
  await (await fc).setFiles({ name: 'people.csv', mimeType: 'text/csv', buffer: Buffer.from(CSV) });
  await expect(page.locator('#dc-grid tbody tr')).toHaveCount(2);
  await expect(page.locator('#dc-grid tbody tr').nth(0)).toContainText('Stays');
  await expect(page.locator('#dc-grid tbody tr').nth(1)).toContainText('Goes');
  await expect(page.locator('[data-dcsel="to"]')).toHaveCount(0);
  await expect(page.locator('#b-act')).toHaveText('Remove 1 duplicate row'); await expect(page.locator('#b-act')).toHaveClass(/primary/);
  expect(await buttonCount(page)).toBeLessThanOrEqual(3);
  await page.locator('#b-act').click();
  await expect.poll(() => posts.filter(p => p.path.endsWith('/views')).at(-1).body.steps).toEqual([{ op: 'dedupe' }]);
  await expect(page.locator('#status')).toHaveText('Removed 1 duplicate row. The original file is unchanged.');
  await expect(page.locator('#b-act')).toHaveText('Download .csv');
  await page.locator('#b-act').click();
  await expect.poll(async () => (await saved(page)).map(s => s.name)).toEqual(['pasted.csv']);
});

/* ── Clipboard & Snippets Studio ── */
// A small clipboard store behind /api/clipboard/*: every request is logged (method, path with query, body).
function clipStore() {
  const db = {
    clips: [{ id: 'c1', content_type: 'text', text_content: 'hello world', source_app: 'Notes', created_at: Date.now() / 1000 - 120, pinned: 0 },
      { id: 'c2', content_type: 'code', text_content: '{"a":1}', source_app: 'Xcode', created_at: Date.now() / 1000 - 30, pinned: 1 },
      { id: 'c3', content_type: 'text', text_content: 'Hi {{name}} on {{date}}', source_app: 'Mail', created_at: Date.now() / 1000 - 10, pinned: 0 }],
    folders: [{ id: 'default', name: 'General' }, { id: 'f2', name: 'Work' }],
    snippets: [{ id: 's1', title: 'Greeting', content: 'Hi {{name}} on {{date}}', folder_id: 'default', trigger_key: ';hi', shortcut_number: null },
      { id: 's2', title: 'Sign-off', content: 'Best, Ana', folder_id: 'f2', trigger_key: null, shortcut_number: 2 }],
  };
  const log = [];
  const handler = async (_b, _n, req) => {
    const url = new URL(req.url()), p = url.pathname.replace('/api/clipboard', ''), m = req.method();
    let body = null; try { body = req.postDataJSON(); } catch { body = null; }
    log.push({ m, url: p + url.search, body });
    if (p === '/history') return { clips: db.clips, total: db.clips.length };
    if (p === '/folders' && m === 'GET') return { folders: db.folders };
    if (p === '/folders') { const f = { id: 'f3', name: body.name }; db.folders.push(f); return { folder: f }; }
    if (p === '/snippets' && m === 'GET') return { snippets: db.snippets };
    if (p === '/snippets') return body.trigger_key === ';dup' ? { status: 409, json: { detail: 'The keyword ;dup is already used by “Greeting”.' } } : { snippet: { ...body, id: 's9' } };
    if (p === '/snippets/render') return { rendered: body.template.replace('{{name}}', body.values.name || '').replace('{{date}}', '2026-12-20') };
    if (p === '/snippets/export') return { version: 1, snippets: db.snippets };
    if (p === '/snippets/import') return { status: 'imported', imported_snippets: 1, imported_folders: 0 };
    if (p === '/transform') return body.transform === 'prettify_json' ? { status: 422, json: { detail: 'Invalid JSON' } } : { result: body.text.toUpperCase() };
    if (p === '/clear') return { status: 'cleared', deleted_count: 2 };
    if (/^\/clips\/[^/]+\/pin$/.test(p)) return { clip: {} };
    if (/^\/(clips|snippets)\/[^/]+$/.test(p) && m === 'DELETE') return { status: 'deleted' };
    return { status: 404, json: { detail: 'Not found' } };
  };
  return { log, routes: { '/api/clipboard/**': handler } };
}
const openStudio = async (page, lic = 'active') => {
  const store = clipStore();
  const { problems } = await start(page, { tool: 'clipboard_manager', lic, routes: store.routes });
  await open(page, 'clipboard_manager');
  return { ...store, problems };
};
const toastIs = (page, text) => expect(page.locator('#toastt')).toHaveText(text);

test('Clipboard: boards and search send 1.0.190\'s history queries; Copy, Paste, Pin, Transform, Delete and Clear call the API and native commands', async ({ page }) => {
  const { log, problems } = await openStudio(page);
  await expect(page.locator('#pg-clist .pg-crow')).toHaveCount(3);
  expect(log.some(r => r.url === '/history?limit=100')).toBe(true);
  expect(log.some(r => r.url === '/snippets')).toBe(true);
  await page.locator('[data-board="Pinned Items"]').click();
  await expect.poll(() => log.filter(r => r.url.startsWith('/history')).at(-1).url).toBe('/history?pinned_only=true&limit=100');
  await page.locator('[data-board="Code & JSON"]').click();
  await expect.poll(() => log.filter(r => r.url.startsWith('/history')).at(-1).url).toBe('/history?category=code&limit=100');
  await page.locator('#pg-cq').fill('hello');
  await expect.poll(() => log.filter(r => r.url.startsWith('/history')).at(-1).url).toBe('/history?search=hello&category=code&limit=100');
  await page.locator('#pg-cq').fill('');
  await page.locator('[data-board="All Clips"]').click();
  await expect(page.locator('#pg-insp h3')).toHaveText('Clip from Notes');
  await expect(page.locator('#pg-istats')).toHaveText('11 chars · 2 words · 1 line');
  expect(await buttonCount(page)).toBeLessThanOrEqual(3);

  await page.locator('#b-dl').click();
  await expect(page.locator('#b-dl')).toHaveClass(/copied/);
  await page.locator('#b-act').click();
  await toastIs(page, 'Pasted into active app!');
  expect(await calls(page, 'result_copy_text')).toEqual([{ text: 'hello world' }, { text: 'hello world' }]);
  expect(await calls(page, 'dictation_paste_text')).toEqual([{ text: 'hello world' }]);
  await page.evaluate(() => { window.__pasteFails = true; });
  await page.locator('.pg-ita').fill('edited');
  await page.locator('#b-act').click();
  await toastIs(page, 'Copied! Press Cmd+V (or Ctrl+V) to paste.');
  expect((await calls(page, 'dictation_paste_text')).at(-1)).toEqual({ text: 'edited' });

  await page.locator('#pg-insp [data-pgpin="c1"]').click();
  await toastIs(page, 'Pinned');
  expect(log.find(r => r.url === '/clips/c1/pin')).toEqual({ m: 'POST', url: '/clips/c1/pin', body: {} });
  await page.locator('#pg-tf').selectOption('uppercase');
  await toastIs(page, 'Applied UPPER & copied to clipboard');
  expect(log.find(r => r.url === '/transform').body).toEqual({ text: 'hello world', transform: 'uppercase' });
  await expect(page.locator('.pg-ita')).toHaveValue('HELLO WORLD');
  expect((await calls(page, 'result_copy_text')).at(-1)).toEqual({ text: 'HELLO WORLD' });
  await page.locator('#pg-tf').selectOption('prettify_json');
  await toastIs(page, 'Transformation error: Invalid JSON');
  await page.locator('#pg-insp [data-pgcdel="c1"]').click();
  await toastIs(page, 'Clip deleted');
  expect(log.some(r => r.m === 'DELETE' && r.url === '/clips/c1')).toBe(true);

  await page.locator('[data-pgmore]').click();
  await page.locator('[data-pgm2="unpinned"]').click();
  await page.locator('#sheet [data-pgdo]').click();
  await toastIs(page, 'Cleared 2 items');
  expect(log.find(r => r.url === '/clear').body).toEqual({ keep_pinned: true });
  await page.locator('[data-pgmore]').click();
  await page.locator('[data-pgm2="all"]').click();
  await page.locator('#sheet [data-pgdo]').click();
  await expect.poll(() => log.filter(r => r.url === '/clear').at(-1).body).toEqual({ keep_pinned: false });
  // Nothing in the store is ever logged to the console.
  expect(problems.join('\n')).not.toContain('hello world');
});

test('Clipboard: the snippet form saves 1.0.190\'s body and shows a refusal; templates render through the API and paste; import, export and folders', async ({ page }) => {
  // The container falls back to a wider system font, so the "Expand & paste" link wraps and a neighbour covers it.
  // macOS CI runs this test with the real font.
  test.skip(!!process.env.OFFICEKIT_UI_CONTAINER, 'The Linux container lays out text with a wider fallback font');
  const { log } = await openStudio(page);
  await page.locator('[data-ttab="Snippets"]').click();
  await expect(page.locator('#pg-clist .pg-crow')).toHaveCount(2);
  await page.locator('[data-pgfold="f2"]').click();
  await expect(page.locator('#pg-clist .pg-crow')).toHaveCount(1);
  await page.locator('[data-pgfold="all"]').click();

  await page.locator('.pg-chead [data-pgm2="new"]').click();
  await page.locator('#sheet [data-cksave]').click();
  await expect(page.locator('#sf-msg')).toHaveText('Title and content are required.');
  await page.locator('#sf-title').fill('  Thanks ');
  await page.locator('#sf-body').fill('Thanks {{name}}');
  await page.locator('#sf-folder').selectOption('f2');
  await page.locator('#sf-trig').fill(';dup');
  await page.locator('#sheet [data-cksave]').click();
  await expect(page.locator('#sf-msg')).toHaveText('The keyword ;dup is already used by “Greeting”.');
  await page.locator('#sf-trig').fill(';ty');
  await page.locator('#sf-num').selectOption('3');
  await page.locator('#sheet [data-cksave]').click();
  await toastIs(page, 'Snippet added');
  expect(log.filter(r => r.m === 'POST' && r.url === '/snippets').at(-1).body).toEqual({ title: 'Thanks', content: 'Thanks {{name}}', folder_id: 'f2', trigger_key: ';ty', shortcut_number: 3, snippet_id: null });

  await page.locator('[data-pgclip="0"]').click();
  await page.locator('#pg-insp [data-pgtpl]').click();
  await expect(page.locator('#sheet [data-cktv]')).toHaveCount(1);
  await page.locator('#sheet [data-cktv="name"]').fill('Ana');
  await expect(page.locator('#pg-tprev')).toHaveText('Hi Ana on 2026-12-20');
  expect(log.filter(r => r.url === '/snippets/render').at(-1).body).toEqual({ template: 'Hi {{name}} on {{date}}', values: { name: 'Ana' }, current_clipboard: '' });
  await page.locator('#sheet [data-ckins]').click();
  await expect.poll(async () => (await calls(page, 'dictation_paste_text')).at(-1)).toEqual({ text: 'Hi Ana on 2026-12-20' });

  await page.locator('#pg-insp [data-pgsedit="s1"]').click();
  await expect(page.locator('#sf-trig')).toHaveValue(';hi');
  await page.locator('#sheet [data-cksave]').click();
  await toastIs(page, 'Snippet saved');
  expect(log.filter(r => r.m === 'POST' && r.url === '/snippets').at(-1).body.snippet_id).toBe('s1');
  await page.locator('#pg-insp [data-pgsrm="s1"]').click();
  await page.locator('#sheet [data-pgdo]').click();
  await toastIs(page, 'Snippet removed');
  expect(log.some(r => r.m === 'DELETE' && r.url === '/snippets/s1')).toBe(true);

  await page.locator('[data-pgmore]').click();
  await page.locator('[data-pgm2="export"]').click();
  await expect.poll(async () => (await saved(page)).length).toBe(1);
  const [exp] = await saved(page);
  expect(exp.name).toMatch(/^officekit-snippets-\d{4}-\d\d-\d\d\.json$/);
  expect(JSON.parse(exp.text).snippets).toHaveLength(2);

  await page.locator('[data-pgmore]').click();
  let chooser = page.waitForEvent('filechooser');
  await page.locator('[data-pgm2="import"]').click();
  await (await chooser).setFiles({ name: 'snips.json', mimeType: 'application/json', buffer: Buffer.from('{"snippets":[{"title":"A","content":"B"}]}') });
  await toastIs(page, 'Imported 1 snippets & 0 folders!');
  expect(log.find(r => r.url === '/snippets/import').body).toEqual({ data: { snippets: [{ title: 'A', content: 'B' }] }, merge: true });
  await page.locator('[data-pgmore]').click();
  chooser = page.waitForEvent('filechooser');
  await page.locator('[data-pgm2="import"]').click();
  await (await chooser).setFiles({ name: 'bad.json', mimeType: 'application/json', buffer: Buffer.from('not json') });
  await toastIs(page, 'Import error: Invalid snippets file format');

  await page.locator('[data-pgfolder]').click();
  await page.locator('#sheet [data-ckfold]').click();
  await expect(page.locator('#pg-fmsg')).toHaveText('Enter a folder name.');
  await page.locator('#pg-fname').fill('Support');
  await page.locator('#sheet [data-ckfold]').click();
  await toastIs(page, 'Folder created');
  expect(log.find(r => r.m === 'POST' && r.url === '/folders').body).toEqual({ name: 'Support', icon: 'fa-folder' });
});

test('Clipboard: Quick paste lists the studio\'s clips, 1–9 paste, Backspace deletes, a template snippet asks for its values', async ({ page }) => {
  const { log } = await openStudio(page);
  await expect(page.locator('#pg-clist .pg-crow')).toHaveCount(3);
  await page.locator('[data-pgqp]').click();
  await expect(page.locator('#pg-pallist .pg-palrow')).toHaveCount(3);
  await expect(page.locator('#pg-pallist .pg-palrow').first()).toContainText('hello world');
  await page.keyboard.press('2');
  await expect.poll(async () => (await calls(page, 'dictation_paste_text')).at(-1)).toEqual({ text: '{"a":1}' });
  await page.keyboard.press('Alt+KeyV');
  await expect(page.locator('#pg-pallist .pg-palrow')).toHaveCount(3);
  await page.locator('#pg-palq').fill('hi');
  await expect(page.locator('#pg-pallist .pg-palrow')).toHaveCount(1);
  await page.locator('#pg-palq').fill('');
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('Backspace');
  await expect.poll(() => log.some(r => r.m === 'DELETE' && r.url === '/clips/c2')).toBe(true);
  await page.keyboard.press('Escape');
  await page.locator('[data-ttab="Snippets"]').click();
  await expect(page.locator('#pg-clist .pg-crow')).toHaveCount(2);
  await page.locator('[data-pgqp]').click();
  await page.locator('#pg-pallist [data-ckpal="0"]').click();
  await expect(page.locator('#sheet [data-cktv="name"]')).toBeVisible();
});

test('Clipboard: a locked Mac reads nothing from the store and shows the lock line; actions ask to activate', async ({ page }) => {
  const { log } = await openStudio(page, 'locked');
  await expect(page.locator('#v-tool .freeline')).toBeVisible();
  await expect(page.locator('#pg-clist')).toContainText('No clipboard items found');
  await page.locator('[data-ttab="Snippets"]').click();
  await expect(page.locator('#pg-clist')).toContainText('No snippets in this folder');
  await page.locator('[data-ttab="Dictation"]').click();
  await expect(page.locator('#pg-clist')).toContainText('No dictation transcripts yet.');
  expect(log).toEqual([]);
  expect(await buttonCount(page)).toBeLessThanOrEqual(3);
});

test('Convert: leaving the converter leaves its file drop behind; another tool\'s drop zone gets its own files', async ({ page }) => {
  await shell(page, 'active');
  await serveCatalogue(page, { tools: [TOOLS.find(t => t.id === 'data_converter'), rec('pdf_merge', 'Merge PDFs', 'PDF')] });
  const converts = [];
  await page.route('**/api/convert/data**', route => { converts.push(route.request().url()); return route.fulfill({ status: 200, body: '[]' }); });
  await openApp(page);
  await open(page, 'data_converter');
  await open(page, 'pdf_merge');
  const zone = page.locator('#v-tool .drop[data-drop]');
  await expect(zone).toBeVisible();
  await zone.evaluate(el => {
    const dt = new DataTransfer(); dt.items.add(new File(['%PDF-1.4'], 'report.pdf', { type: 'application/pdf' }));
    el.dispatchEvent(new DragEvent('drop', { bubbles: true, cancelable: true, dataTransfer: dt }));
  });
  await expect(page.locator('#v-tool')).toContainText('report.pdf');
  await sleep(300);
  expect(converts).toEqual([]);
});
