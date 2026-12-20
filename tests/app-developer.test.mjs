import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';
import vm from 'node:vm';

// Developer & network (plan 2026-12-20-redesign-phase-d2-developer): the 1.0.190 clients moved into ui/data/developer.js
// send the bodies the old page sent, keep its client checks and messages, and refuse answers the old page refused.
const window = { OfficeKitApi: { url: p => `http://api${p}` } };
vm.runInNewContext(fs.readFileSync(new URL('../ui/data/developer.js', import.meta.url), 'utf8'),
  { window, URL, TextEncoder, Object, JSON, Error, Number, Array, Set, Map, Promise, globalThis: {} });
const D = window.OfficeKitDeveloper;
const reply = (status, body) => { const calls = []; const f = async (url, init) => { calls.push({ url, body: JSON.parse(init.body) }); return { ok: status < 300, status, json: async () => body }; }; f.calls = calls; return f; };
const fails = async p => { try { await p; } catch (e) { return e; } assert.fail('expected a refusal'); };

test('devtools/process: the 1.0.190 operation names, bodies and answers', async () => {
  const f = reply(200, { result: 'aGk=' });
  assert.equal(await D.process('base64_encode', 'hi', f), 'aGk=');
  assert.deepEqual(f.calls[0], { url: 'http://api/api/devtools/process', body: { operation: 'base64_encode', content: 'hi' } });
  const jwt = reply(200, { header: { alg: 'HS256' }, payload: { sub: '1' }, is_verified: false, notice: 'Not verified.' });
  await D.process('decode_jwt', 'a.b.c', jwt);
  assert.equal(jwt.calls[0].body.operation, 'jwt_decode');
  assert.match((await fails(D.process('decode_jwt', 'a.b.c', reply(200, { header: {}, payload: {}, is_verified: true, notice: 'x' })))).message, /invalid developer-tool response/);
  assert.match((await fails(D.process('base64_encode', 'x', reply(200, { result: 1 })))).message, /invalid developer-tool response/);
});

test('devtools/process: client checks send nothing; a refusal reads as 1.0.190 wrote it', async () => {
  const f = reply(200, { result: '' });
  const bad = await fails(D.process('format_json', '{"a":', f));
  assert.equal(bad.message, 'This JSON is not valid. Check commas, brackets and quoted property names, then format again.');
  assert.equal(bad.inputError, true);
  assert.equal((await fails(D.process('base64_encode', '\ud800', f))).message, 'Text must contain valid Unicode.');
  assert.equal((await fails(D.process('base64_encode', 'x'.repeat(1_048_577), f))).message, 'Input must not exceed 1 MiB UTF-8.');
  assert.equal(f.calls.length, 0);
  assert.equal((await fails(D.process('base64_decode', '%%', reply(422, { detail: 'x' })))).message, 'Use valid Base64 that decodes to UTF-8 text. Check the characters and padding, then try again.');
  assert.equal((await fails(D.process('yaml_to_json', ':', reply(422, {})))).message, 'This YAML is not valid. Check indentation and punctuation, then try again.');
  assert.equal((await fails(D.process('base64_encode', 'x', reply(500, {})))).message, 'Input could not be processed locally. Check the selected operation and input.');
});

test('crypto/hashes: the key limit, the HMAC only when a key is given, and strict hex checks', async () => {
  const hashes = { md5: 'a'.repeat(32), sha1: 'b'.repeat(40), sha256: 'c'.repeat(64), sha512: 'd'.repeat(128), crc32: 'e'.repeat(8) };
  const f = reply(200, hashes);
  assert.deepEqual(await D.hashes('hello', undefined, f), hashes);
  assert.deepEqual(f.calls[0].body, { text: 'hello' });
  const k = reply(200, { ...hashes, hmac_sha256: 'f'.repeat(64) });
  await D.hashes('hello', 'key', k);
  assert.deepEqual(k.calls[0].body, { text: 'hello', secret: 'key' });
  const long = await fails(D.hashes('x', 'k'.repeat(4097), f));
  assert.equal(long.message, 'Shorten the HMAC key to 4,096 UTF-8 bytes or fewer, then try again. Current key: 4,097 bytes.');
  assert.equal(long.validationField, 'developer-tools-secret');
  assert.match((await fails(D.hashes('x', 'key', reply(200, hashes)))).message, /invalid hash response/);
  assert.match((await fails(D.hashes('x', undefined, reply(200, { ...hashes, md5: 'A'.repeat(32) })))).message, /invalid hash response/);
  assert.equal((await fails(D.hashes('x', undefined, reply(422, {})))).message, 'Hash calculation failed. Check the text and HMAC key length.');
});

test('network: requests are checked before they leave, and inconsistent answers are refused', async () => {
  assert.equal(D.validRequest('ping', { target: 'example.com', count: 4, timeout_seconds: 7 }), true);
  assert.equal(D.validRequest('ping', { target: 'a b', count: 4, timeout_seconds: 7 }), false);
  assert.equal(D.validRequest('ping', { target: 'example.com', count: 11, timeout_seconds: 7 }), false);
  assert.equal(D.validIp('1.1.1.1'), true);
  assert.equal(D.validIp('256.1.1.1'), false);
  const dns = { hostname: 'example.com', record_type: 'A', status: 'success', records: ['93.184.215.14'], truncated: false, nameserver: null, duration_ms: 12 };
  const req = { hostname: 'example.com', record_type: 'A', timeout_seconds: 3 };
  assert.equal(D.validResponse('dns', dns, req), true);
  assert.equal(D.validResponse('dns', { ...dns, records: [] }, req), false);
  assert.equal(D.validResponse('dns', { ...dns, records: ['::1'] }, req), false);
  const ping = { target: 'example.com', status: 'reachable', packets_sent: 4, packets_received: 4, packet_loss_percent: 0, latency_ms: { min: 1, avg: 2, max: 3, stddev: 0.5 } };
  assert.equal(D.validResponse('ping', ping, { target: 'example.com', count: 4, timeout_seconds: 7 }), true);
  assert.equal(D.validResponse('ping', { ...ping, packets_received: 3 }, { target: 'example.com', count: 4, timeout_seconds: 7 }), false);
  const calls = [];
  const out = await D.queryDns({ hostname: ' example.com ', recordType: 'ALL', timeoutSeconds: 3, nameserver: '1.1.1.1' }, async (kind, p) => { calls.push(p); return p.record_type; });
  assert.deepEqual(calls.map(c => c.record_type), ['A', 'AAAA', 'CNAME', 'NS', 'MX', 'TXT']);
  assert.deepEqual({ ...calls[0] }, { hostname: 'example.com', timeout_seconds: 3, nameserver: '1.1.1.1', record_type: 'A' });
  assert.equal(out.length, 6);
  await assert.rejects(D.queryDns({ hostname: 'example.com', recordType: 'DKIM', selector: '', timeoutSeconds: 3 }), { message: 'Enter the DKIM selector from your mail provider (for example google or selector1).' });
  await assert.rejects(D.request('ping', { target: 'example.com', count: 4, timeout_seconds: 7 }, reply(200, { ...ping, target: 'other.com' })), { message: 'OfficeKit received an incomplete or inconsistent network result.' });
});

test('DNS explanations read SPF terms and MX providers as 1.0.190 did', () => {
  const spf = D.explain('SPF', { records: ['v=spf1 include:_spf.google.com -all'] });
  assert.match(spf.intro, /^SPF lists the servers/);
  assert.deepEqual([...spf.points], ['include:_spf.google.com: also allows the servers that _spf.google.com lists (usually a mail provider).', '-all: everything else is rejected (strict, recommended).']);
  assert.match(D.explain('MX', { records: [{ preference: 1, exchange: 'aspmx.l.google.com' }] }).points[0], /tried first\. This is Google Workspace/);
  assert.equal(D.explain('A', { records: ['1.1.1.1'] }), null);
});
