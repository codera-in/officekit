import { goTool } from './go-tool.mjs';
import { expect, test } from '@playwright/test';
import { buttonCount, openApp, rec, serveCatalogue } from './catalogue-real.mjs';

// Developer & network against the real local API (plan 2026-12-20-redesign-phase-d2-developer, Task D2-4): the page shows
// what the Python API answers for the same input.
const API = `http://127.0.0.1:${process.env.OFFICEKIT_UI_TEST_API_PORT || '19873'}`;
const TOOLS = [rec('devtools_format', 'JSON & YAML', 'Developer & network'), rec('developer_utilities', 'Developer utilities', 'Developer & network'), rec('text_diff', 'Text Diff', 'Developer & network'),
  rec('network_diagnostics', 'Network diagnostics', 'Developer & network')];
const ask = async (request, path, data) => {
  const r = await request.post(`${API}${path}`, { data, headers: { authorization: `Bearer ${process.env.OFFICEKIT_UI_TEST_TOKEN}` } });
  expect(r.status()).toBe(200);
  return r.json();
};
const open = async (page, id) => {
  await serveCatalogue(page, { tools: TOOLS });
  const problems = await openApp(page);
  await goTool(page, id);
  await expect(page.locator('#v-tool')).toBeVisible();
  return problems;
};

test('Hash: the API\'s digests of the text, and an HMAC with a key', async ({ page, request }) => {
  const d = await ask(request, '/api/crypto/hashes', { text: 'hello' });
  const k = await ask(request, '/api/crypto/hashes', { text: 'hello', secret: 'key' });
  const problems = await open(page, 'developer_utilities');
  await page.locator('[role=tab][data-dvtab="Hash"]').click();
  await page.locator('#dvb-in').fill('hello');
  await page.locator('#b-act').click();
  await expect(page.locator('#dvb-out')).toHaveValue(JSON.stringify(d, null, 2));
  await page.locator('#dvb-key').fill('key');
  await page.locator('#b-act').click();
  await expect(page.locator('#dvb-out')).toHaveValue(new RegExp(k.hmac_sha256));
  expect(await buttonCount(page)).toBeLessThanOrEqual(3);
  expect(problems).toEqual([]);
});

test('Base64: encode and decode through the API', async ({ page, request }) => {
  const enc = await ask(request, '/api/devtools/process', { operation: 'base64_encode', content: 'héllo wörld' });
  await open(page, 'developer_utilities');
  await page.locator('[role=tab][data-dvtab="Base64"]').click();
  await page.locator('#dvb-in').fill('héllo wörld');
  await page.locator('#b-act').click();
  await expect(page.locator('#dvb-out')).toHaveValue(enc.result);
  await page.locator('#dvb-op').selectOption('Decode Base64');
  await page.locator('#dvb-in').fill('%%%');
  await page.locator('#b-act').click();
  await expect(page.locator('#v-tool .errline')).toContainText('Use valid Base64 that decodes to UTF-8 text.');
});

test('JSON & YAML: formats as 1.0.190 did and turns JSON into the API\'s YAML', async ({ page, request }) => {
  const src = '{"b": 1, "a": [1, 2.50], "c": {"x": null}}';
  const yaml = await ask(request, '/api/devtools/process', { operation: 'json_to_yaml', content: src });
  const problems = await open(page, 'devtools_format');
  await page.locator('#dvj-in').fill(src);
  await expect(page.locator('#dvj-out')).toHaveText('{\n  "b": 1,\n  "a": [\n    1,\n    2.50\n  ],\n  "c": {\n    "x": null\n  }\n}');
  await page.locator('[data-dvj-view="To YAML"]').click();
  await expect(page.locator('#dvj-out')).toHaveText(yaml.result);
  await page.locator('#dvj-in').fill('a: [1, 2');
  await expect(page.locator('#dvj-err')).toContainText('Not valid JSON or YAML');
  expect(problems).toEqual([]);
});

test('Text diff: the API\'s counts and changed lines', async ({ page, request }) => {
  const a = 'one\ntwo\nthree\n', b = 'one\n2\nthree\nfour\n';
  const d = await ask(request, '/api/developer/text-diffs', { original: a, changed: b, whitespace: 'exact', line_endings: 'normalize', unicode_nfc: false });
  const problems = await open(page, 'text_diff');
  await page.locator('#ct-a').fill(a);
  await page.locator('#ct-b').fill(b);
  await expect(page.locator('#ct-out')).toContainText(`${d.stats.deleted} removed · ${d.stats.changed} changed · ${d.stats.inserted} added`);
  await expect(page.locator('#ct-out .diff .a')).toHaveCount(d.rows.filter(r => r.op === 'insert' || r.op === 'change').length);
  await page.locator('[data-ct-view="As plain text"]').click();
  await expect(page.locator('#ct-out pre')).toHaveText(d.patch);
  await expect(page.locator('#b-act')).toBeEnabled();
  expect(problems).toEqual([]);
});

test('Network diagnostics › This Mac: the interfaces this Mac reports, read on the open', async ({ page, request }) => {
  const d = await ask(request, '/api/network/interfaces', { include_addresses: true });
  const problems = await open(page, 'network_diagnostics');
  await page.locator('[data-nw-tab="This Mac"]').click();
  const card = page.locator('#v-tool .tool > .card').first();
  if (d.active) await expect(card).toContainText(`· ${d.active.interface}`);
  else await expect(card).toContainText('No active connection');
  await expect(page.locator('#status')).toContainText('Read from this Mac at');
  await expect(page.locator('#b-act')).toBeEnabled();
  expect(await buttonCount(page)).toBeLessThanOrEqual(3);
  expect(problems).toEqual([]);
});

test('Hashes opened by its own name shows the API\'s digests of the typed text, never a sample', async ({ page, request }) => {
  const d = await ask(request, '/api/crypto/hashes', { text: 'hello' });
  await serveCatalogue(page, { tools: [rec('crypto_hashes', 'Hash generator', 'Developer & network'), rec('developer_utilities', 'Developer utilities', 'Developer & network')] });
  const problems = await openApp(page);
  await goTool(page, 'crypto_hashes');
  await page.locator('#v-tool textarea').first().fill('hello');
  await page.locator('#b-act').click();
  await expect.poll(() => page.evaluate(() => [...document.querySelectorAll('#v-tool textarea,#v-tool pre,#tresult')].map(e => e.value || e.textContent).join('\n'))).toContain(d.sha256);
  expect(problems).toEqual([]);
});
