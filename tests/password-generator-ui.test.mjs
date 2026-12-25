import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import vm from './helpers/vm.mjs';
import { fileURLToPath } from 'node:url';

// The password client the new generator runs on: scripts/build-app-ui.mjs cuts createOfficekitPasswordClient out of
// legacy/index.html into the bundle (OfficeKitPrivacyCode.passwords) and ui/wire/privacy.js calls it. The cases about
// the old screen are in tests/app-password-parity.test.mjs, against the new one (docs/parity/test-migration).
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const html = readFileSync(path.join(root, 'legacy/index.html'), 'utf8');
const build = readFileSync(path.join(root, 'scripts/build-app-ui.mjs'), 'utf8');
const wire = readFileSync(path.join(root, 'ui/wire/privacy.js'), 'utf8');
const registry = readFileSync(path.join(root, 'officekit/engines/engine_comms.py'), 'utf8');
const apiClientSource = html.match(/function createOfficekitPasswordClient\([\s\S]*?\n        \}\n/)?.[0];

function loadClient(fetchImpl, readResponse = async (response) => {
  if (!response.ok) throw new Error(`HTTP ${response.status}`);
  return response.json();
}) {
  assert.ok(apiClientSource, 'password API client exists');
  const context = { fetchImpl, readResponse, officekitApiUrl: (url) => url, URLSearchParams };
  vm.runInNewContext(`${apiClientSource}\nglobalThis.client = createOfficekitPasswordClient({ fetchImpl, readResponse, apiUrl: officekitApiUrl });`, context);
  return context.client;
}

test('password generator calls the bounded local API without retaining the result', async () => {
  let request;
  const client = loadClient(async (url, options) => {
    request = { url, options };
    return { ok: true, json: async () => ({ password: 'A1!bcdefghij', theoretical_search_space_bits: 75.4 }) };
  });
  const result = await client.generatePassword({ length: 12, includeSymbols: true });
  assert.equal(request.url, '/api/crypto/password?length=12&include_symbols=true');
  assert.equal(request.options.method, 'POST');
  assert.equal(request.options.cache, 'no-store');
  assert.deepEqual(JSON.parse(JSON.stringify(result)), { value: 'A1!bcdefghij', bits: 75.4 });
  assert.equal(JSON.stringify(request).includes(result.value), false);
});

test('passphrase generation sends only validated options and accepts configured separator', async () => {
  let request;
  const client = loadClient(async (url, options) => {
    request = { url, options };
    return { ok: true, json: async () => ({ passphrase: 'amber.river.cloud.gentle.stone.moon', word_count: 6, separator: '.', theoretical_search_space_bits: 77.5 }) };
  });
  const result = await client.generatePassphrase({ wordCount: 6, separator: '.' });
  assert.equal(request.url, '/api/crypto/passphrase');
  assert.deepEqual(JSON.parse(request.options.body), { word_count: 6, separator: '.' });
  assert.deepEqual(JSON.parse(JSON.stringify(result)), { value: 'amber.river.cloud.gentle.stone.moon', bits: 77.5 });
});

test('invalid bounds and malformed API success payloads fail closed', async () => {
  const client = loadClient(async () => ({ ok: true, json: async () => ({ password: 'short', theoretical_search_space_bits: 1 }) }));
  await assert.rejects(client.generatePassword({ length: 11, includeSymbols: true }), /length/);
  await assert.rejects(client.generatePassword({ length: 12, includeSymbols: true }), /response/);
  await assert.rejects(client.generatePassphrase({ wordCount: 5, separator: ' ' }), /word count/);
  await assert.rejects(client.generatePassphrase({ wordCount: 6, separator: '-' }), /separator/);
});

test('the generator is searchable, and the new page generates through this client', () => {
  assert.match(registry, /"password_generator": \[[^\]]*passphrase/);
  assert.match(build, /const passwords=createOfficekitPasswordClient\(\{fetchImpl:\(\.\.\.a\)=>globalThis\.fetch\(\.\.\.a\),readResponse:officekitReadApiResponse,apiUrl:p=>globalThis\.OfficeKitApi\.url\(p\)\}\);/);
  assert.match(wire, /await PV\.passwords\.generatePassword\(\{length:Number\(PW\.length\),includeSymbols:PW\.symbols\}\)/);
  assert.match(wire, /await PV\.passwords\.generatePassphrase\(\{wordCount:PW\.words,separator:PW\.separator\}\)/);
});
