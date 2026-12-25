import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';
import { privacyCodeSource } from '../scripts/build-app-ui.mjs';

// Privacy & security (plan 2026-12-20-redesign-phase-d5-files-storage-privacy, D5-1): 1.0.190's password client, bit
// estimate and PII report check are cut out of legacy/index.html; the build stops by name when one moves or changes.
const html = fs.readFileSync(new URL('../legacy/index.html', import.meta.url), 'utf8');
const named = /build-app-ui: the Privacy code could not be cut out of legacy\/index\.html/;

test('the Privacy cut runs and keeps 1.0.190\'s functions', () => {
  const code = privacyCodeSource(html);
  for (const name of ['createOfficekitPasswordClient', 'officekitPasswordBits', 'officekitPiiValidateScan', 'officekitPiiOutputFilename', 'officekitWriteScreenshotClipboardImage', 'officekitReadApiResponse']) assert.match(code, new RegExp(`function ${name}\\(`));
});

test('the build stops by name when a cut moves or answers differently', () => {
  assert.throws(() => privacyCodeSource(html.replace('function createOfficekitPasswordClient(', 'function makePasswordClient(')), named);
  assert.throws(() => privacyCodeSource(html.replace('const sizes = includeSymbols ? [26, 26, 10, 21]', 'const sizes = includeSymbols ? [26, 26, 10, 30]')), named);
  assert.throws(() => privacyCodeSource(html.replace("'username', 'ip_address'", "'username'")), named);
  assert.throws(() => privacyCodeSource(html.replace("mode === 'redact' ? 'redacted' : 'masked'}${extension}", "mode}${extension}")), named);
  assert.throws(() => privacyCodeSource(html.replace('async function officekitWriteScreenshotClipboardImage(', 'async function writeImage(')), named);
});

test('the generator keeps 1.0.190\'s request bounds before any request', async () => {
  const calls = [];
  const vm = await import('node:vm');
  const api = vm.runInNewContext(`${privacyCodeSource(html)}\n({createOfficekitPasswordClient})`, { URLSearchParams, Error, Object, Number, JSON, BigInt, Math, Set, Array, String });
  const c = api.createOfficekitPasswordClient({ fetchImpl: (...a) => { calls.push(a); return {}; }, readResponse: async () => ({}), apiUrl: p => p });
  for (const length of [11, 257, 20.5]) await assert.rejects(c.generatePassword({ length, includeSymbols: true }), /between 12 and 256/);
  await assert.rejects(c.generatePassphrase({ wordCount: 5, separator: ' ' }), /between 6 and 12/);
  await assert.rejects(c.generatePassphrase({ wordCount: 6, separator: '-' }), /supported word separator/);
  assert.equal(calls.length, 0);
});
