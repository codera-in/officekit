import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { loadDevLiveCore } from './helpers/devlive.mjs';

// The URL view of the new Developer utilities runs on these 1.0.190 helpers (ui/wire/developer.js dvUrlEnc, dvUrlDec,
// dvUrlParts call OfficeKitDevCode.core). The cases about the old mock and the old panel are gone
// (docs/parity/test-migration).
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const registry = fs.readFileSync(path.join(root, 'officekit/engines/engine_comms.py'), 'utf8');
const wire = fs.readFileSync(path.join(root, 'ui/wire/developer.js'), 'utf8');
const core = loadDevLiveCore();
// The helpers run in their own realm, so compare plain copies.
const plain = value => JSON.parse(JSON.stringify(value));

test('URL codec is searchable, and the URL view encodes, decodes and lists parts with these helpers', () => {
  assert.match(registry, /"id": "url_codec"/);
  assert.match(registry, /"url_codec": \[[^\]]*percent encode[^\]]*percent decode/);
  assert.match(wire, /dvUrlEnc=\(s,whole\)=>DCORE\.urlEncode\(s,whole\?'url':'component'\)/);
  assert.match(wire, /dvUrlDec=s=>DCORE\.urlDecode\(s,DVS\.url\.mode==='Whole URL'\?'url':'component'\)/);
  assert.match(wire, /dvUrlParts=p=>\{ const r=DCORE\.urlParts\(p\)/);
});

test('component encoding matches the API: every reserved character, including !\'()*, is escaped', () => {
  assert.equal(core.urlEncode('Search & filter / café'), 'Search%20%26%20filter%20%2F%20caf%C3%A9');
  assert.equal(core.urlEncode("it's (a) test!*"), 'it%27s%20%28a%29%20test%21%2A');
  assert.equal(core.urlEncode('a-b_c.d~e'), 'a-b_c.d~e');
  assert.equal(core.urlDecode('Search%20%26%20filter%20%2F%20caf%C3%A9'), 'Search & filter / café');
  for (const sample of ['', 'plain', 'name=Ada Lovelace&city=London, UK', '😀 ünïcödé', '%already%encoded']) assert.equal(core.urlDecode(core.urlEncode(sample)), sample, sample);
});

test('whole-URL mode keeps the structure and escapes the rest', () => {
  assert.equal(core.urlEncode('https://example.com/a b?q=café&x=1', 'url'), 'https://example.com/a%20b?q=caf%C3%A9&x=1');
  assert.equal(core.urlDecode('https://example.com/a%20b?q=caf%C3%A9', 'url'), 'https://example.com/a b?q=café');
});

test('malformed escapes, invalid UTF-8, invalid Unicode and oversized text are explained, not thrown raw', () => {
  assert.throws(() => core.urlDecode('100%'), /"%" at character 4 is not a valid escape/);
  assert.throws(() => core.urlDecode('a%GGb'), /"%GG" at character 2/);
  assert.throws(() => core.urlDecode('%C3%28'), /don't spell valid UTF-8/);
  assert.throws(() => core.urlEncode('\ud800'), /valid Unicode/);
  assert.throws(() => core.urlEncode('x'.repeat(1_048_577)), /1 MB/); // "1 MiB" until 52ddae2 (plain words)
  assert.throws(() => core.urlEncode('😀'.repeat(262145)), /1 MB/);
  assert.equal(core.urlEncode('x'.repeat(1_048_576)).length, 1_048_576, 'exactly 1 MiB is accepted');
});

test('the Parts table lists URL pieces and each query parameter, and stays hidden for plain text', () => {
  const full = core.urlParts('https://shop.example.com/search?q=red%20shoes&size=42&size=43#top');
  assert.equal(full.full, true);
  assert.deepEqual(plain(full.rows.map(row => [row[0], row[1]])), [['Scheme', 'https'], ['Host', 'shop.example.com'], ['Path', '/search'], ['Fragment', 'top'], ['q', 'red shoes'], ['size', '42'], ['size', '43']]);
  const query = core.urlParts('name=Ada Lovelace&city=London, UK');
  assert.equal(query.full, false);
  assert.deepEqual(plain(query.rows.map(row => row[1])),['Ada Lovelace', 'London, UK']);
  assert.equal(core.urlParts('just some words'), null);
  assert.equal(core.urlParts(''), null);
  assert.equal(core.urlParts('https://exa mple.com'), null);
  const many = core.urlParts(Array.from({ length: 150 }, (_, index) => `k${index}=v`).join('&'));
  assert.equal(many.rows.length, 100, 'at most 100 parameters are listed');
});
