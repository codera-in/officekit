import { goTool } from './go-tool.mjs';
import { expect, test } from '@playwright/test';
import { buttonCount, openApp, rec, serveCatalogue } from './catalogue-real.mjs';
import { stubNativeLicense } from './license-state.mjs';

// Developer & network on a stubbed API (plan 2026-12-20-redesign-phase-d2-developer): each view posts the 1.0.190 body,
// shows the answer or the 1.0.190 message, the latest answer wins, and Copy and Download hold the real result.
const TOOLS = [rec('devtools_format', 'JSON & YAML', 'Developer & network'), rec('developer_utilities', 'Developer utilities', 'Developer & network'), rec('text_lines', 'Sort & clean lines', 'Developer & network'),
  rec('text_find', 'Find, replace & extract', 'Developer & network'), rec('text_metrics', 'Text Metrics', 'Developer & network'),
  rec('uuid_generator', 'UUID Generator', 'Developer & network'), rec('timestamp_converter', 'Timestamp Converter', 'Developer & network'),
  rec('jwt_inspector', 'Offline JWT Inspector', 'Developer & network'), rec('json_compare', 'JSON Compare', 'Developer & network'),
  ...[['text_slug', 'Slugify'], ['text_case', 'Change case'], ['text_strip_html', 'Strip HTML'], ['text_smart_quotes', 'Smart quotes'], ['text_placeholder', 'Placeholder text'], ['text_trim_lines', 'Trim lines'], ['text_shuffle_lines', 'Shuffle lines'], ['text_extract_links', 'Extract links']].map(([id, name]) => rec(id, name, 'Developer & network')),
  rec('network_diagnostics', 'Network diagnostics', 'Developer & network'), rec('url_codec', 'URL Encoder & Decoder', 'Developer & network')];

async function start(page, { lic = 'active', routes = {}, tool } = {}) {
  await stubNativeLicense(page, lic);
  await page.addInitScript(() => {
    const invoke = window.__TAURI__.core.invoke;
    window.__calls = [];
    window.__TAURI__.core.invoke = (command, args) => {
      if (command === 'officekit_api_token') return Promise.resolve('0123456789abcdef0123456789abcdef');
      if (command === 'officekit_api_origin') return Promise.resolve('http://127.0.0.1:8000');
      if (command === 'result_copy_text' || command === 'result_save') {
        window.__calls.push({ command, args });
        return Promise.resolve(command === 'result_save' ? { state: 'saved', name: args.suggestedName } : null);
      }
      return invoke(command, args);
    };
  });
  await serveCatalogue(page, { tools: TOOLS.filter(t => [tool].flat().includes(t.id)) });
  const posts = [];
  for (const [path, answer] of Object.entries(routes)) {
    await page.route(`**${path}`, async route => {
      const body = route.request().postDataJSON();
      posts.push({ path, body });
      const a = typeof answer === 'function' ? await answer(body, posts.filter(p => p.path === path).length) : answer;
      if (a === 'down') return route.abort();
      return route.fulfill(a && typeof a.status === 'number' ? a : { json: a });
    });
  }
  const problems = await openApp(page);
  return { posts, problems };
}
const open = async (page, id) => {
  await goTool(page, id);
  await expect(page.locator('#v-tool')).toBeVisible();
};
// From one tool straight to another, as a ⌘K result does.
const jump = (page, id) => page.evaluate(id => { const b = document.createElement('button'); b.dataset.tool = id; document.querySelector('#v-start').append(b); b.click(); b.remove(); }, id);
const calls = page => page.evaluate(() => window.__calls);
const copied = async page => (await calls(page)).filter(c => c.command === 'result_copy_text').map(c => c.args.text);
const HASHES = { md5: '5d41402abc4b2a76b9719d911017c592', sha1: 'aaf4c61ddcc5e8a2dabede0f3b482cd9aea9434d', sha256: 'c'.repeat(64), sha512: 'd'.repeat(128), crc32: '3610a686' };
const sleep = ms => new Promise(r => setTimeout(r, ms));

test('Hash posts the 1.0.190 body; Copy and Download hold the digests; the HMAC key is never stored', async ({ page }) => {
  const { posts, problems } = await start(page, { tool: 'developer_utilities', routes: { '/api/crypto/hashes': b => (b.secret ? { ...HASHES, hmac_sha256: 'e'.repeat(64) } : HASHES) } });
  await open(page, 'developer_utilities');
  await page.locator('[role=tab][data-dvtab="Hash"]').click();
  await page.locator('#dvb-key').fill('s3cret-key');
  await page.locator('#dvb-in').fill('hello');
  await expect(page.locator('#dvb-res')).toContainText('e'.repeat(64)); // typed is enough: nothing to press
  expect(posts[0].body).toEqual({ text: 'hello', secret: 's3cret-key' });
  await page.locator('[data-dvb-hash="sha256"]').click();
  await expect.poll(() => copied(page)).toEqual([HASHES.sha256]);
  await page.getByRole('button', { name: 'Copy result' }).click();
  await expect.poll(async () => (await copied(page)).at(-1)).toBe(JSON.stringify({ ...HASHES, hmac_sha256: 'e'.repeat(64) }, null, 2));
  await page.getByRole('button', { name: 'Download result' }).click();
  await expect.poll(async () => (await calls(page)).filter(c => c.command === 'result_save').map(c => c.args.suggestedName)).toEqual(['officekit-result.txt']);
  const stored = await page.evaluate(() => JSON.stringify({ ...localStorage }) + JSON.stringify({ ...sessionStorage }));
  expect(stored).not.toContain('s3cret-key');
  await expect(page.locator('#dvb-key')).toHaveAttribute('maxlength', '4096');
  expect(posts).toHaveLength(1);
  expect(await buttonCount(page)).toBeLessThanOrEqual(3);
  expect(problems).toEqual([]);
});

test('Base64: the API down shows the 1.0.190 message and keeps the input', async ({ page }) => {
  await start(page, { tool: 'developer_utilities', routes: { '/api/devtools/process': { status: 500, json: {} } } });
  await open(page, 'developer_utilities');
  await page.locator('[role=tab][data-dvtab="Base64"]').click();
  await page.locator('#dvb-in').fill('hello');
  await expect(page.locator('#v-tool .errline')).toContainText('Input could not be processed locally. Check the selected operation and input.');
  await expect(page.locator('#dvb-in')).toHaveValue('hello');
});

test('Text asks for counts, nine cases and five transformations, and copies the 1.0.190 counts', async ({ page }) => {
  const counts = { graphemes: 11, code_points: 11, utf8_bytes: 11, utf16_units: 11, words: 2, lines: 1, blank_lines: 0, whitespace: 1, longest_line_graphemes: 11 };
  const { posts } = await start(page, { tool: 'text_metrics', routes: {
    '/api/developer/text-analyses': counts,
    '/api/developer/text-case-conversions': b => ({ result: `${b.style}:${b.text}` }),
    '/api/developer/text-transformations': b => ({ result: `${b.transform}:${b.text}` }),
  } });
  await open(page, 'text_metrics');
  await page.locator('#dvx-in').fill('Hello World');
  await expect(page.locator('#dvx-out')).toContainText('snake:Hello World');
  await expect(page.locator('#dvx-out')).toContainText('smart_quotes:Hello World');
  expect(posts.filter(p => p.path.endsWith('case-conversions')).map(p => p.body.style).sort()).toEqual(['camel', 'constant', 'kebab', 'lower', 'pascal', 'sentence', 'snake', 'title', 'upper']);
  expect(posts.find(p => p.path.endsWith('case-conversions')).body).toEqual({ text: 'Hello World', style: expect.any(String), locale: 'root' });
  await page.locator('#b-act').click();
  await expect.poll(() => copied(page)).toEqual([expect.stringContaining('Graphemes: 11\nCode points: 11')]);
  await page.locator('[data-dvx-copy="kebab-case"]').click();
  await expect.poll(async () => (await copied(page)).at(-1)).toBe('kebab:Hello World');
});

const TEXT = { '/api/developer/text-analyses': { graphemes: 2, code_points: 2, utf8_bytes: 2, utf16_units: 2, words: 1, lines: 1, blank_lines: 0, whitespace: 0, longest_line_graphemes: 2 },
  '/api/developer/text-case-conversions': b => ({ result: `${b.style}:${b.text}` }), '/api/developer/text-transformations': b => ({ result: `${b.transform}:${b.text}` }) };
const JOBS = [['text_slug', 'slug:Hi'], ['text_strip_html', 'strip_html:Hi'], ['text_smart_quotes', 'smart_quotes:Hi', '[data-dvx-q="Straight"]', 'straight_quotes:Hi'], ['text_case', 'sentence:Hi', 'UPPERCASE', 'upper:Hi']];
for (const [id, first, pick, second] of JOBS) test(`${id} shows its own result first, under the text, and the main button copies it`, async ({ page }) => {
  const { problems } = await start(page, { tool: id, routes: TEXT });
  await open(page, id);
  await expect(page.locator('#b-act')).toBeDisabled();
  await page.locator('#dvx-in').fill('Hi');
  await expect(page.locator('#dvx-job')).toHaveText(first);
  await expect(page.locator('#dvx-out > *').first()).toHaveClass(/dv-jobcard/);
  await expect(page.locator('#dvx-out .stats')).toBeHidden(); // the counts wait behind the line below
  await page.locator('#b-act').click();
  await expect.poll(() => copied(page)).toEqual([first]);
  if (pick) {
    if (pick.startsWith('[')) await page.locator(pick).click(); else await page.locator('[data-dvsel="style"]').selectOption(pick);
    await expect(page.locator('#dvx-job')).toHaveText(second);
    await page.locator('#b-act').click();
    await expect.poll(async () => (await copied(page)).at(-1)).toBe(second);
  }
  await page.locator('.dv-more summary').click();
  await expect(page.locator('#dvx-out .stats')).toBeVisible();
  expect(await buttonCount(page)).toBeLessThanOrEqual(3);
  expect(problems).toEqual([]);
});

test('Placeholder text needs no text: it is there at once, in the length chosen, and is copied', async ({ page }) => {
  await start(page, { tool: 'text_placeholder', routes: TEXT });
  await open(page, 'text_placeholder');
  await expect(page.locator('#dvx-in')).toHaveCount(0);
  const three = await page.locator('#dvx-job').textContent();
  expect(three.split('\n\n')).toHaveLength(3);
  await page.locator('[data-dvsel="paras"]').selectOption('1 paragraph');
  await expect(page.locator('#dvx-job')).toHaveText(three.split('\n\n')[0]);
  await page.locator('#b-act').click();
  await expect.poll(() => copied(page)).toEqual([three.split('\n\n')[0]]);
});

test('Trim lines says how many it trimmed, or that there was nothing to trim', async ({ page }) => {
  await start(page, { tool: 'text_trim_lines', routes: { '/api/developer/line-operations': b => ({ result: 'a\nb', lines_in: 2, lines_out: 2, trimmed: b.text.includes(' ') ? 1 : 0, removed_empty: 0, removed_duplicates: 0 }) } });
  await open(page, 'text_trim_lines');
  await page.locator('#dvl-in').fill(' a\nb');
  await expect(page.locator('#status')).toHaveText('2 lines in, 2 out · trimmed 1');
  await page.locator('#dvl-in').fill('a\nb');
  await expect(page.locator('#status')).toHaveText('2 lines in, 2 out · nothing to trim');
});

test('Shuffle lines can shuffle again', async ({ page }) => {
  const { posts } = await start(page, { tool: 'text_shuffle_lines', routes: { '/api/developer/line-operations': (b, n) => ({ result: `order ${n}`, lines_in: 2, lines_out: 2, trimmed: 0, removed_empty: 0, removed_duplicates: 0 }) } });
  await open(page, 'text_shuffle_lines');
  await page.locator('#dvl-in').fill('a\nb');
  await expect(page.locator('#dvl-out')).toHaveValue('order 1');
  await page.getByRole('button', { name: 'Shuffle again' }).click();
  await expect(page.locator('#dvl-out')).toHaveValue('order 2');
  expect(posts.at(-1).body.then).toBe('shuffle');
  expect(await buttonCount(page)).toBeLessThanOrEqual(3);
});

test('Extract links with none says so and leaves nothing to copy or save', async ({ page }) => {
  await start(page, { tool: 'text_extract_links', routes: { '/api/developer/text-extractions': { items: [], total: 0, unique_count: 0, spans: [], spans_truncated: false } } });
  await open(page, 'text_extract_links');
  await page.locator('#dvf-in').fill('nothing here');
  await expect(page.locator('#status')).toHaveText('No links in this text');
  await expect(page.locator('#b-act')).toBeDisabled();
  await expect(page.locator('#b-dl')).toBeDisabled();
});

test('Lines: the 1.0.190 body, the answer\'s counts, and the latest edit wins over a slow answer', async ({ page }) => {
  const { posts } = await start(page, { tool: 'text_lines', routes: { '/api/developer/line-operations': async (b, n) => {
    if (n === 1) await sleep(800);
    return { result: b.text.toUpperCase(), lines_in: 3, lines_out: 2, removed_empty: 1, removed_duplicates: 0 };
  } } });
  await open(page, 'text_lines');
  await page.locator('#dvl-in').fill('first');
  await page.waitForTimeout(250);
  await page.locator('#dvl-in').fill('second');
  await expect(page.locator('#dvl-out')).toHaveValue('SECOND');
  await page.waitForTimeout(900);
  await expect(page.locator('#dvl-out')).toHaveValue('SECOND');
  expect(posts.at(-1).body).toEqual({ text: 'second', trim: false, remove_empty: false, dedupe: false, ignore_case: false, sort: 'none', then: 'keep' });
  await expect(page.locator('#status')).toContainText('3 lines in, 2 out · removed 1 empty');
  await page.locator('#b-dl').click();
  await expect.poll(async () => (await calls(page)).filter(c => c.command === 'result_save').length).toBe(1);
});

test('Find: a bad pattern reads as 1.0.190 wrote it; extraction lists the answer', async ({ page }) => {
  const { posts } = await start(page, { tool: 'text_find', routes: {
    '/api/developer/text-replacements': { status: 422, json: { detail: { code: 'pattern_invalid', position: 3 }, code: 'pattern_invalid', position: 3 } },
    '/api/developer/text-extractions': { items: ['a@x.com', 'b@y.org'], total: 3, unique_count: 2, spans: [], spans_truncated: false },
  } });
  await open(page, 'text_find');
  await page.locator('#dvf-in').fill('mail a@x.com b@y.org a@x.com');
  await page.locator('#dvf-find').fill('(ab');
  await expect(page.locator('#dvf-msg')).toContainText('The pattern is not valid near character 4.');
  await page.locator('[data-dvf-mode="Extract"]').click();
  await expect(page.locator('#dvf-out')).toHaveValue('a@x.com\nb@y.org');
  expect(posts.at(-1).body).toEqual({ text: 'mail a@x.com b@y.org a@x.com', kind: 'emails', unique: true, sort: false });
  await expect(page.locator('#status')).toContainText('3 found, 2 unique');
});

test('Saved stays with the tool it was pressed in: the next tool\'s Download is ready at once', async ({ page }) => {
  await start(page, { tool: ['text_lines', 'text_find'], routes: { '/api/developer/line-operations': b => ({ result: b.text, lines_in: 2, lines_out: 2, removed_empty: 0, removed_duplicates: 0 }) } });
  await open(page, 'text_lines');
  await page.locator('#v-tool textarea').first().fill('a\nb');
  await expect(page.locator('#b-dl')).toBeEnabled();
  await page.locator('#b-dl').click();
  await expect(page.locator('#b-dl')).toHaveClass(/cm-on/);
  await jump(page, 'text_find');
  await expect(page.locator('#v-tool, #crumbs').filter({ hasText: 'Find, replace' }).first()).toBeVisible({ timeout: 1000 });
  expect(await page.locator('#b-dl').getAttribute('class')).not.toContain('cm-on');
});

test('until a new tool has its first answer, the last tool\'s Copy and Download are off', async ({ page }) => {
  let release; const held = new Promise(r => { release = r; });
  await start(page, { tool: ['text_lines', 'text_find'], routes: {
    '/api/developer/line-operations': b => ({ result: b.text, lines_in: 2, lines_out: 2, removed_empty: 0, removed_duplicates: 0 }),
    '/api/developer/text-extractions': async () => { await held; return { items: ['a@x.com'], total: 1, unique_count: 1, spans: [], spans_truncated: false }; },
  } });
  await open(page, 'text_find');
  await page.locator('[data-dvf-mode="Extract"]').click();
  await page.locator('#dvf-in').fill('a@x.com');
  await open(page, 'text_lines');
  await page.locator('#dvl-in').fill('a');
  await expect(page.locator('#b-dl')).toBeEnabled();
  await jump(page, 'text_find');
  await expect(page.locator('#dvf-in')).toBeVisible();
  await expect(page.locator('#b-dl')).toBeDisabled();
  release();
  await expect(page.locator('#b-dl')).toBeEnabled();
});

test('UUID: new ones on open from the API; Copy holds them', async ({ page }) => {
  const ids = Array.from({ length: 5 }, (_, i) => `0000000${i}-0000-4000-8000-000000000000`);
  const { posts } = await start(page, { tool: 'uuid_generator', routes: { '/api/developer/uuids': { uuids: ids, version: 4, count: 5 } } });
  await open(page, 'uuid_generator');
  await expect(page.locator('#dvq-out')).toHaveText(ids.join('\n'));
  expect(posts[0].body).toEqual({ version: 4, count: 5, case: 'lower', style: 'canonical' });
  await page.locator('#b-act').click();
  await expect.poll(() => copied(page)).toEqual([`${ids.join('\n')}\n`]);
});

test('JWT decodes on this Mac and copies the payload; nothing is sent', async ({ page }) => {
  const { posts } = await start(page, { tool: 'jwt_inspector', routes: { '/api/devtools/process': { result: '' } } });
  await open(page, 'jwt_inspector');
  const b64 = o => Buffer.from(JSON.stringify(o)).toString('base64url');
  await page.locator('#dvw-in').fill(`${b64({ alg: 'HS256', typ: 'JWT' })}.${b64({ sub: 'user-1' })}.c2ln`);
  await expect(page.locator('#dvw-out')).toContainText('No expiry date');
  await page.locator('#b-act').click();
  await expect.poll(() => copied(page)).toEqual(['{\n  "sub": "user-1"\n}']);
  await page.locator('#dvw-in').fill('a.b');
  await expect(page.locator('#dvw-out')).toContainText('A JWT has three parts separated by dots (header.payload.signature); this has 2.');
  expect(posts).toEqual([]);
});

test('JSON Compare lists the API\'s changes by path and copies them as a patch', async ({ page }) => {
  const { posts } = await start(page, { tool: 'json_compare', routes: {
    '/api/developer/json-diffs': { equal: false, changes: [{ path: '$.a', kind: 'changed', before: 1, after: 2 }], truncated: false, counts: { changed: 1 } },
    '/api/developer/text-diffs': { equal: false, rows: [], patch: '--- a\n+++ b\n', stats: { deleted: 0, changed: 1, inserted: 0 } },
  } });
  await open(page, 'json_compare');
  await page.locator('#ct-a').fill('{"a":1}');
  await page.locator('#ct-b').fill('{"a":2}');
  await expect(page.locator('#ct-out')).toContainText('1 → 2');
  expect(posts.find(p => p.path.endsWith('json-diffs')).body).toEqual({ original: '{"a":1}', changed: '{"a":2}', array_order: 'ordered', numeric: 'value' });
  await page.locator('#b-act').click();
  await expect.poll(() => copied(page)).toEqual(['$.a: 1 → 2\n']);
});

const DNS = t => ({ hostname: 'example.com', record_type: t.record_type, status: t.record_type === 'A' ? 'success' : 'no_records', records: t.record_type === 'A' ? ['93.184.215.14'] : [], truncated: false, nameserver: null, duration_ms: 12 });
const PING = { target: 'example.com', status: 'reachable', packets_sent: 4, packets_received: 4, packet_loss_percent: 0, latency_ms: { min: 10, avg: 12, max: 15, stddev: 1.5 } };

test('Network: Check runs DNS and a ping, then offers Copy report (the 1.0.190 report) and Check again', async ({ page }) => {
  const { posts, problems } = await start(page, { tool: 'network_diagnostics', routes: { '/api/network/dns': DNS, '/api/network/ping': PING, '/api/network/interfaces': { include_addresses: true, privacy_notice: 'x', interfaces: [], truncated: false } } });
  await open(page, 'network_diagnostics');
  await page.locator('#nw-host').fill('https://Example.com/path');
  await expect(page.locator('#abar button:not([hidden])')).toHaveText(['Check']);
  await page.locator('#b-act').click();
  await expect(page.locator('#v-tool')).toContainText('Reachable');
  await expect(page.locator('#v-tool')).toContainText('93.184.215.14');
  expect(posts.filter(p => p.path.endsWith('/dns')).map(p => p.body.record_type)).toEqual(['A', 'AAAA', 'CNAME', 'NS', 'MX', 'TXT']);
  expect(posts.find(p => p.path.endsWith('/ping')).body).toEqual({ target: 'example.com', count: 4, timeout_seconds: 7 });
  expect(await buttonCount(page)).toBeLessThanOrEqual(3);
  await expect(page.locator('#abar button:not([hidden])')).toHaveText(['Copy report', 'Check again']);
  await page.locator('#abar button', { hasText: 'Copy report' }).click();
  await expect.poll(async () => (await copied(page))[0] || '').toMatch(/^Network check · example\.com\nChecked \d\d:\d\d\n\nPing: Reachable · 4 of 4 replies · 0% loss\nMin 10\.0 ms · Average 12\.0 ms · Max 15\.0 ms · Jitter 1\.50 ms\n\nDNS · system resolver\nA: 93\.184\.215\.14/);
  await page.locator('[data-nw-copy="A"]').click();
  await expect.poll(async () => (await copied(page)).at(-1)).toBe('93.184.215.14');
  expect(problems).toEqual([]);
});

test('Network: a host that does not exist skips the ping; an IP skips DNS; bad options stay on this Mac', async ({ page }) => {
  const { posts } = await start(page, { tool: 'network_diagnostics', routes: { '/api/network/dns': b => ({ ...DNS(b), status: 'nxdomain', records: [] }), '/api/network/ping': b => ({ ...PING, target: b.target }) } });
  await open(page, 'network_diagnostics');
  await page.locator('#nw-host').fill('typo.example');
  await page.locator('#nw-host').press('Enter');
  await expect(page.locator('#v-tool')).toContainText("typo.example doesn't exist. Check the spelling.");
  expect(posts.some(p => p.path.endsWith('/ping'))).toBe(false);
  await page.locator('#nw-host').fill('1.1.1.1');
  await page.locator('#nw-host').press('Enter');
  await expect(page.locator('#v-tool')).toContainText('an IP address needs no lookup');
  expect(posts.filter(p => p.path.endsWith('/dns')).every(p => p.body.hostname === 'typo.example')).toBe(true);
  await page.locator('[data-nw="opt"]').click();
  await page.locator('#nw-cnt').fill('11');
  await page.locator('#nw-host').press('Enter');
  await expect(page.locator('#v-tool .errline')).toContainText('Ping count must be a whole number from 1 to 10.');
});

test('Network on a Mac that is not activated asks to activate before anything is sent', async ({ page }) => {
  const { posts } = await start(page, { tool: 'network_diagnostics', lic: 'locked', routes: { '/api/network/dns': DNS, '/api/network/ping': PING, '/api/network/interfaces': { status: 500, json: {} } } });
  await open(page, 'network_diagnostics');
  await page.locator('#nw-host').fill('example.com');
  await page.locator('#nw-host').press('Enter');
  await expect(page.locator('#v-activate, #sheet.on').first()).toBeVisible();
  expect(posts.filter(p => p.path.endsWith('/dns') || p.path.endsWith('/ping'))).toEqual([]);
});

test('This Mac on a Mac that is not activated reads nothing', async ({ page }) => {
  const { posts } = await start(page, { tool: 'network_diagnostics', lic: 'locked', routes: { '/api/network/interfaces': { status: 500, json: {} } } });
  await open(page, 'network_diagnostics');
  await page.locator('[data-nw-tab="This Mac"]').click();
  await page.waitForTimeout(300);
  await expect(page.locator('#v-tool')).not.toContainText('192.168.1.42');
  expect(posts.filter(p => p.path.endsWith('/interfaces'))).toEqual([]);
});

for (const [tool, input] of [['devtools_format', '#dvj-in'], ['url_codec', '#dvu-plain'], ['text_lines', '#dvl-in'], ['text_find', '#dvf-in']]) {
  test(`${tool} opens empty, not on the prototype's sample text (1.0.190)`, async ({ page }) => {
    const { posts } = await start(page, { tool });
    await open(page, tool);
    await expect(page.locator(input)).toHaveValue('');
    await expect(page.locator('#v-tool')).not.toContainText(/Quarterly report|banana|dana\.reyes/);
    expect(posts).toEqual([]);
  });
}

test('Compare › Text opens empty and sends nothing until both sides are typed (1.0.190)', async ({ page }) => {
  const { posts } = await start(page, { tool: 'json_compare', routes: { '/api/developer/text-diffs': { equal: true, rows: [], patch: '', stats: { deleted: 0, changed: 0, inserted: 0 } } } });
  await open(page, 'json_compare');
  await expect(page.locator('#ct-a')).toHaveValue('');
  await expect(page.locator('#ct-b')).toHaveValue('');
  await page.waitForTimeout(300);
  await expect(page.locator('#v-tool')).not.toContainText('Meeting moved');
  expect(posts).toEqual([]);
});

test('Timestamp rows that update during a click do not swallow it, and Copy copies the new value', async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem('officekit.timestamp.zones.v1', '["America/New_York"]'));
  await start(page, { tool: 'timestamp_converter', routes: { '/api/developer/time-zones': { zones: ['UTC', 'America/New_York'], local_zone: 'UTC' },
    '/api/developer/timestamp-conversions': b => { const ms = Number(b.value) * 1000; return { unix_milliseconds: ms, instant_utc: new Date(ms).toISOString(), conversions: [] }; } } });
  await open(page, 'timestamp_converter');
  const rows = page.locator('.dv-rows'), box = page.locator('#dvt-in');
  await box.fill('1733307200');
  await expect(rows).toContainText('1733307200000');
  await page.locator('[data-dvt-rm]').hover();
  await page.mouse.down();
  await box.fill('1733307260');
  await expect(rows).toContainText('1733307260000');
  await page.mouse.up();
  await expect(page.locator('[data-dvt-rm]')).toHaveCount(0);
  await page.locator('[data-dvt-copy="Milliseconds"]').click();
  await expect.poll(() => copied(page)).toEqual(['1733307260000']);
});
