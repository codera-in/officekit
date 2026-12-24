import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';
import vm from 'node:vm';

// The redesigned app's data layer (plan 2026-12-19-redesign-port-prototype, Task A2). The local-API client is the
// old page's, moved here unchanged; its tests moved with it from tests/ui-api-routing.test.mjs.
const api = fs.readFileSync(new URL('../ui/data/api.js', import.meta.url), 'utf8');
const helper = fs.readFileSync(new URL('../ui/data/helper.js', import.meta.url), 'utf8');
const source = fs.readFileSync(new URL('../ui/data/source.js', import.meta.url), 'utf8');
const TOKEN = '0123456789abcdef0123456789abcdef';

function load({ protocol = 'tauri:', hostname = 'localhost', search = '', invoke, internals, fetch = async () => ({ ok: true }) } = {}) {
  const window = { location: { protocol, hostname, search, href: `${protocol}//${hostname}/${search}` }, setTimeout, clearTimeout, fetch, FormData,
    __TAURI__: invoke ? { core: { invoke } } : undefined, __TAURI_INTERNALS__: internals, addEventListener() {} };
  const context = { window, URL, Headers, Request, Promise, AbortController, URLSearchParams, console, setTimeout, clearTimeout };
  vm.runInNewContext(`${api}\n${source}\n${helper}`, context);
  return window;
}

test('Tauri sends API calls to the loopback sidecar; browser development keeps same-origin paths', () => {
  assert.equal(load().OfficeKitApi.url('/api/health'), 'http://127.0.0.1:8000/api/health');
  assert.equal(load({ protocol: 'http:', hostname: 'tauri.localhost' }).OfficeKitApi.url('/api/health'), 'http://127.0.0.1:8000/api/health');
  assert.equal(load({ protocol: 'http:', hostname: '127.0.0.1' }).OfficeKitApi.url('/api/health'), '/api/health');
});

test('tauri dev serves the page over http from 127.0.0.1, and the app is still told apart by Tauri\'s own internals', () => {
  const dev = load({ protocol: 'http:', hostname: '127.0.0.1', search: '?fixture=prototype', internals: {} });
  assert.equal(dev.OfficeKitApi.url('/api/system/metrics'), 'http://127.0.0.1:8000/api/system/metrics');
  assert.equal(dev.OfficeKitData.source, 'real');
  // A browser test that stubs only __TAURI__ stays a browser page.
  assert.equal(load({ protocol: 'http:', hostname: '127.0.0.1', invoke: async () => null }).OfficeKitApi.url('/api/x'), '/api/x');
});

test('API fetches carry the cached bearer token and go to the sidecar origin; other requests are untouched', async () => {
  const calls = [];
  const window = load({
    invoke: async command => (command === 'officekit_api_token' ? TOKEN : command === 'officekit_api_origin' ? 'http://127.0.0.1:8017' : assert.fail(command)),
    fetch: async (input, init) => { calls.push({ input, init }); return { ok: true }; },
  });
  await window.fetch('http://127.0.0.1:8000/api/tools/search');
  await window.fetch('https://cdn.example/assets.css');
  assert.equal(calls[0].input, 'http://127.0.0.1:8017/api/tools/search');
  assert.equal(new Headers(calls[0].init.headers).get('authorization'), `Bearer ${TOKEN}`);
  assert.equal(Object.keys(calls[1].init).length, 0);
});

test('a file that arrives short is sent again, and only a request with files says how big they are', async () => {
  const calls = [], answers = [425, 425, 200];
  const window = load({ protocol: 'http:', hostname: '127.0.0.1', fetch: async (input, init) => { calls.push({ input, init }); return { status: answers.shift() ?? 425 }; } });
  const body = new FormData(); body.append('file', new Blob(['12345']), 'a.txt'); body.append('note', 'é');
  assert.equal((await window.fetch('/api/x', { method: 'POST', body, headers: { A: 'b' } })).status, 200);
  assert.deepEqual(calls.map(c => new Headers(c.init.headers).get('x-officekit-upload-bytes')), ['5', '5', '5']);
  assert.equal(new Headers(calls[0].init.headers).get('a'), 'b');
  calls.length = 0; assert.equal((await window.fetch('/api/x', { method: 'POST', body })).status, 425); assert.equal(calls.length, 3); // it gives up
  calls.length = 0; await window.fetch('/api/x', { method: 'POST', body: 'text' }); await window.fetch('https://elsewhere.example/up', { method: 'POST', body });
  assert.deepEqual(calls.map(c => c.init.headers), [undefined, undefined]);
});

test('the client fails closed on a bad token or a non-loopback origin', async () => {
  let requests = 0;
  const count = async () => { requests += 1; return { ok: true }; };
  await assert.rejects(load({ invoke: async () => 'bad', fetch: count }).fetch('http://127.0.0.1:8000/api/health'), /invalid local API credential/);
  await assert.rejects(load({ invoke: async () => `${TOKEN} x`, fetch: count }).fetch('http://127.0.0.1:8000/api/health'), /invalid local API credential/);
  await assert.rejects(load({ invoke: async c => (c === 'officekit_api_token' ? TOKEN : 'http://example.com'), fetch: count }).fetch('http://127.0.0.1:8000/api/health'), /invalid local API address/);
  assert.equal(requests, 0);
});

test('a hung request times out and is aborted', async () => {
  let signal;
  const window = load({ protocol: 'http:', hostname: '127.0.0.1', fetch: (_u, init) => { signal = init.signal; return new Promise(() => {}); } });
  await assert.rejects(window.OfficeKitApi.json('/api/tools/search', { timeoutMs: 5 }), /timed out/);
  assert.equal(signal.aborted, true);
});

test('json() returns the body, and an HTTP error carries the API detail', async () => {
  const reply = (status, body) => async () => ({ ok: status < 400, status, json: async () => body });
  assert.deepEqual(await load({ protocol: 'http:', hostname: '127.0.0.1', fetch: reply(200, { a: 1 }) }).OfficeKitApi.json('/api/x'), { a: 1 });
  await assert.rejects(load({ protocol: 'http:', hostname: '127.0.0.1', fetch: reply(403, { detail: 'license_required' }) }).OfficeKitApi.json('/api/x'),
    err => err.status === 403 && /license_required/.test(err.message));
});

test('the fixture source is reachable only outside the app, with ?fixture=prototype', () => {
  assert.equal(load({ protocol: 'http:', hostname: '127.0.0.1', search: '?fixture=prototype' }).OfficeKitData.source, 'fixture');
  assert.equal(load({ protocol: 'http:', hostname: '127.0.0.1' }).OfficeKitData.source, 'real');
  assert.equal(load({ search: '?fixture=prototype' }).OfficeKitData.source, 'real', 'never inside the Tauri app');
  assert.equal(load({ protocol: 'http:', hostname: 'tauri.localhost', search: '?fixture=prototype' }).OfficeKitData.source, 'real');
});

test('licence states map onto what the prototype draws, and checking never denies', () => {
  const { licenceView } = load().OfficeKitData;
  const plain = v => JSON.parse(JSON.stringify(v));
  assert.deepEqual(plain(licenceView('active')), { lic: 'active', unlocked: true, pending: false });
  assert.deepEqual(plain(licenceView('none')), { lic: 'none', unlocked: true, pending: false }, 'nothing gated when the native state is unreadable, and never called Activated');
  assert.deepEqual(plain(licenceView('checking')), { lic: 'checking', unlocked: false, pending: true });
  for (const state of ['locked', 'expired', 'revoked', 'removed']) assert.equal(licenceView(state).unlocked, false, state);
  assert.equal(licenceView('garbage').lic, 'locked');
});
