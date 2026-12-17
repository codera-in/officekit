import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { createServer, resolveFile } from '../scripts/ui-test-static-server.mjs';

function site() {
  const root = mkdtempSync(path.join(tmpdir(), 'ui-static-'));
  mkdirSync(path.join(root, 'assets'));
  writeFileSync(path.join(root, 'index.html'), '<!doctype html><title>t</title>');
  for (let index = 0; index < 120; index += 1) writeFileSync(path.join(root, 'assets', `s${index}.js`), `window.s${index}=1;`);
  writeFileSync(path.join(root, 'assets', 'a.css'), 'body{}');
  writeFileSync(path.join(path.dirname(root), 'outside-secret.txt'), 'no');
  return root;
}

async function listen(t, root) {
  const server = createServer(root);
  await new Promise(resolve => server.listen({ port: 0, host: '127.0.0.1', backlog: 511 }, resolve));
  t.after(() => new Promise(resolve => server.close(resolve)));
  return `http://127.0.0.1:${server.address().port}`;
}

test('the root and a folder serve index.html; a missing file, a traversal and a bad escape are 404', () => {
  const root = site();
  assert.equal(resolveFile(root, '/'), path.join(root, 'index.html'));
  assert.equal(resolveFile(root, '/assets/a.css?v=2'), path.join(root, 'assets', 'a.css'));
  assert.equal(resolveFile(root, '/assets'), null, 'a folder without index.html is not listed');
  assert.equal(resolveFile(root, '/nope.js'), null);
  assert.equal(resolveFile(root, '/../outside-secret.txt'), null);
  assert.equal(resolveFile(root, '/%2e%2e/outside-secret.txt'), null);
  assert.equal(resolveFile(root, '/%E0%A4%A'), null);
});

test('types, HEAD and methods: scripts are JavaScript, HEAD has no body, POST is refused', async t => {
  const base = await listen(t, site());
  const page = await fetch(`${base}/`);
  assert.equal(page.status, 200);
  assert.match(page.headers.get('content-type'), /^text\/html/);
  assert.match(await page.text(), /<title>t<\/title>/);
  assert.match((await fetch(`${base}/assets/s1.js`)).headers.get('content-type'), /^text\/javascript/);
  const head = await fetch(`${base}/assets/a.css`, { method: 'HEAD' });
  assert.equal(head.status, 200);
  assert.equal(await head.text(), '');
  assert.equal((await fetch(`${base}/`, { method: 'POST' })).status, 405);
  assert.equal((await fetch(`${base}/api/tools`)).status, 404);
});

test('120 files requested at once all load: no connection is reset (Python http.server reset these)', async t => {
  const base = await listen(t, site());
  const results = await Promise.all(Array.from({ length: 120 }, (_, index) =>
    fetch(`${base}/assets/s${index}.js`, { headers: { connection: 'close' } }).then(async response => [response.status, await response.text()])));
  results.forEach(([status, body], index) => {
    assert.equal(status, 200, `s${index}.js`);
    assert.equal(body, `window.s${index}=1;`);
  });
});
