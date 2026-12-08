// Live developer views and the Network diagnostics page (UI item 11, approved mock developer-tools, 2026-12-04).
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { webcrypto } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { loadDevLiveCore, panelSource, countedButtons, sliceSource } from './helpers/devlive.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const html = fs.readFileSync(path.join(root, 'index.html'), 'utf8');
const buildScript = fs.readFileSync(path.join(root, 'scripts/build-ui-assets.mjs'), 'utf8');
const core = loadDevLiveCore();
const plain = value => JSON.parse(JSON.stringify(value));

// ---- screens ----

test('each live view and the Network page show at most 3 counted buttons, with Copy as the main action', () => {
  const expected = {
    'devlive-json-formatter-panel': ['Copy', 'Download .json'],
    'devlive-url-codec-panel': ['Copy encoded'],
    'devlive-jwt-inspector-panel': ['Copy payload'],
    'devlive-data-convert-panel': ['Download', 'Copy'],
    'tab-network': ['Copy report'],
  };
  for (const [id, labels] of Object.entries(expected)) {
    const buttons = countedButtons(panelSource(html, id));
    assert.deepEqual(buttons, labels, id);
    assert.ok(buttons.length <= 3, `${id} keeps the 3-button limit`);
  }
  assert.match(panelSource(html, 'devlive-json-formatter-panel'), /id="devlive-json-copy" class="btn btn-primary"/);
});

test('live views have no Run button and choose files from the work area, never the action bar', () => {
  for (const id of ['devlive-json-formatter-panel', 'devlive-url-codec-panel', 'devlive-jwt-inspector-panel', 'devlive-data-convert-panel']) {
    const source = panelSource(html, id);
    // A segmented mode toggle (the data converter's Convert | Clean & explore) is not a run button.
    const withoutToggles = source.replace(/<button\b[^>]*aria-pressed=[^>]*>[^<]*<\/button>/g, '');
    assert.doesNotMatch(withoutToggles, />\s*(Run|Format|Convert|Decode|Encode)\s*</, `${id} updates as you type`);
    const dock = source.slice(source.indexOf('<footer'));
    assert.doesNotMatch(dock, /Choose file|type="file"/, `${id} keeps file choice out of the bar`);
  }
  assert.match(panelSource(html, 'devlive-data-convert-panel'), /class="ok-devlive-split">[\s\S]*id="devlive-data-open" class="ok-text-link"[\s\S]*id="devlive-data-drop"[\s\S]*<\/div>\s*<footer/);
  assert.match(panelSource(html, 'devlive-json-formatter-panel'), /id="devlive-json-open" class="ok-text-link"/);
});

test('live views sit in the converter tab as converter modes, so private beta and the licence guard still apply', () => {
  const setMode = html.match(/function setConverterMode\(mode\) \{[\s\S]*?\n        \}/)?.[0];
  assert.match(setMode, /const liveDeveloperModes = \['json_formatter', 'url_codec', 'jwt_inspector', 'data_convert'\];/);
  assert.match(setMode, /window\.OfficeKitDevLive\?\.open\(converterMode\)/);
  assert.match(setMode, /requireLicensedTool\(\{ converterMode: mode \}/);
  assert.ok(html.indexOf('id="devlive-json-formatter-panel"') > html.indexOf('id="tab-converter"'));
  assert.match(buildScript, /\['calculators', 'developer',[^\]]*\]\.flatMap\(slice =>/, 'the developer slice is copied into dist-ui');
  assert.match(html, /<script src="\.\/assets\/officekit-slice-developer\.js"><\/script>/);
});

test('the slice keeps markup out: every value reaches the page as text', () => {
  const live = sliceSource.slice(sliceSource.indexOf('// ---- Live developer views: pure helpers'));
  assert.doesNotMatch(live, /innerHTML|insertAdjacentHTML|outerHTML|document\.write/);
  assert.doesNotMatch(live, /console\.(log|info|debug)/, 'inputs are never logged');
  assert.doesNotMatch(live, /localStorage\.setItem\([^)]*(json|jwt|token|host)/i, 'inputs and hosts are not stored');
});

// ---- JSON ----

test('valid JSON is formatted keeping key order and the exact number text', () => {
  const source = '{"b":1,"a":[1.50,2e3,{"z":null,"y":true}],"c":"x\\u00e9"}';
  assert.equal(core.formatJson(source), '{\n  "b": 1,\n  "a": [\n    1.50,\n    2e3,\n    {\n      "z": null,\n      "y": true\n    }\n  ],\n  "c": "x\\u00e9"\n}');
  assert.equal(core.formatJson(source, { minify: true }), '{"b":1,"a":[1.50,2e3,{"z":null,"y":true}],"c":"x\\u00e9"}');
  assert.equal(core.formatJson('{"a":{"b":1}}', { indent: 'tab' }), '{\n\t"a": {\n\t\t"b": 1\n\t}\n}');
  assert.equal(core.formatJson('{"a":[]}', { indent: 4 }), '{\n    "a": []\n}');
  assert.equal(core.formatJson('  42  '), '42');
});

test('JSON errors name the line, column and a plain-language reason', () => {
  const cases = [
    ['{\n  "a": 1,\n}', 'trailing_comma', 2, 9, 'Remove it'],
    ["{'a': 1}", 'single_quotes', 1, 2, 'Use double quotes'],
    ['{a: 1}', 'unquoted_key', 1, 2, 'Quote the keys'],
    ['{"a": 1 "b": 2}', 'missing_comma', 1, 9, null],
    ['{"a": [1, 2', 'unexpected_end', 1, 12, null],
    ['{"a": 1, "a": 2}', 'duplicate_key', 1, 10, null],
    ['{} {}', 'trailing_text', 1, 4, null],
    ['{"a": "line\nbreak"}', 'bad_string', 1, 12, null],
    ['{"a": 01}', 'bad_number', 1, 7, null],
    ['{"a": NaN}', 'bad_number', 1, 7, null],
    ['{"a": undefined}', 'bad_word', 1, 7, null],
    ['// note\n{}', 'comment', 1, 1, null],
    ['', 'unexpected_end', 1, 1, null],
  ];
  for (const [source, kind, line, column, fixLabel] of cases) {
    const result = core.analyzeJson(source);
    assert.equal(result.ok, false, source);
    assert.equal(result.error.kind, kind, source);
    assert.equal(result.error.line, line, `${source} line`);
    assert.equal(result.error.column, column, `${source} column`);
    assert.equal(result.error.fixLabel, fixLabel, `${source} fix`);
    assert.ok(result.error.title && result.error.explain, `${source} is explained`);
  }
  assert.throws(() => core.formatJson('{,}'), error => error.jsonError?.kind === 'unexpected');
});

test('JSON nesting and size are bounded without overflowing the stack', () => {
  assert.equal(core.analyzeJson(`${'['.repeat(128)}${']'.repeat(128)}`).ok, true, '128 levels are allowed');
  assert.equal(core.analyzeJson(`${'['.repeat(129)}${']'.repeat(129)}`).error.kind, 'too_deep');
  assert.equal(core.analyzeJson(`[${Array(100001).fill(0).join(',')}]`).error.kind, 'too_many_nodes');
  assert.equal(core.formatJson(`${'['.repeat(128)}${']'.repeat(128)}`, { minify: true }).length, 256);
});

test('one-click fixes repair trailing commas, single quotes and unquoted keys without touching strings', () => {
  assert.equal(core.fixJson('{"a": [1, 2,], "b": "x, ]",}', 'trailing_comma'), '{"a": [1, 2], "b": "x, ]"}');
  assert.equal(core.fixJson("{'a': 'it\\'s \"ok\"'}", 'single_quotes'), '{"a": "it\'s \\"ok\\""}');
  assert.equal(core.fixJson('{name: "a", nested: {deep_key: 1}, url: "http://x"}', 'unquoted_key'), '{"name": "a", "nested": {"deep_key": 1}, "url": "http://x"}');
  for (const [broken, kind] of [['{"a":1,}', 'trailing_comma'], ["{'a':'b'}", 'single_quotes'], ['{a:1}', 'unquoted_key']]) assert.equal(core.analyzeJson(core.fixJson(broken, kind)).ok, true, kind);
});

test('JSON or YAML is detected from the first character, and output is coloured by token', () => {
  assert.equal(core.detectStructured(''), 'empty');
  assert.equal(core.detectStructured('  {"a":1}'), 'json');
  assert.equal(core.detectStructured('[1,'), 'json', 'a broken JSON document still reports JSON errors');
  assert.equal(core.detectStructured('name: Ada\nlist:\n  - 1'), 'yaml');
  assert.equal(core.detectStructured('42'), 'json');
  assert.deepEqual(plain(core.highlightJson('{"k": "v", "n": -1.5, "t": true}').filter(([, cls]) => cls)), [['"k"', 'k'], ['"v"', 's'], ['"n"', 'k'], ['-1.5', 'n'], ['"t"', 'k'], ['true', 'p']]);
  assert.deepEqual(plain(core.lineNumbers('a\nb\nc', 2)), [['1', ''], ['2', 'mark'], ['3', '']]);
});

// ---- JWT ----

const b64url = value => Buffer.from(typeof value === 'string' ? value : JSON.stringify(value)).toString('base64url');
const NOW = Date.UTC(2026, 11, 4, 12, 0, 0);

function token(payload, header = { alg: 'HS256', typ: 'JWT' }, signature = 'c2ln') {
  return `${b64url(header)}.${b64url(payload)}.${signature}`;
}

test('a token is decoded locally, with or without "Bearer ", and malformed parts are named', () => {
  const decoded = core.decodeJwt(`Bearer ${token({ sub: '42', name: 'Ada' })}`);
  assert.equal(decoded.payload.sub, '42');
  assert.equal(decoded.header.alg, 'HS256');
  assert.throws(() => core.decodeJwt('abc.def'), /three parts .* this has 2/);
  assert.throws(() => core.decodeJwt(`${b64url('{"alg":')}.${b64url({})}.x`), /header is not JSON/);
  assert.throws(() => core.decodeJwt(`${b64url({})}.${b64url('[1]')}.x`), /payload must be a JSON object/);
  assert.throws(() => core.decodeJwt(`${b64url({})}.${b64url({})}.a+b`), /signature is not valid Base64URL/);
  assert.throws(() => core.decodeJwt(`${b64url({})}.@@@.x`), /payload is not valid Base64URL/);
  assert.throws(() => core.decodeJwt('x'.repeat(1_048_577)), /1 MiB/);
  assert.equal(core.decodeJwt(`${b64url({ alg: 'none' })}.${b64url({})}.`).parts[2], '', 'unsigned tokens decode');
});

test('the headline says whether a token is valid, expired, not yet valid or has no expiry', () => {
  const at = seconds => NOW / 1000 + seconds;
  assert.equal(core.jwtTiming({ exp: at(3600) }, NOW).state, 'valid');
  assert.match(core.jwtTiming({ exp: at(3600) }, NOW).detail, /expires in 1 h/);
  assert.equal(core.jwtTiming({ exp: at(-90) }, NOW).state, 'expired');
  assert.match(core.jwtTiming({ exp: at(-90) }, NOW).detail, /1 min ago/);
  assert.equal(core.jwtTiming({ exp: at(0) }, NOW).state, 'expired', 'exp equal to now is expired');
  assert.equal(core.jwtTiming({ exp: at(3600), nbf: at(60) }, NOW).state, 'not_yet');
  assert.equal(core.jwtTiming({ sub: 'x' }, NOW).state, 'no_exp');
  assert.equal(core.jwtTiming({ exp: 'tomorrow' }, NOW).state, 'invalid_exp');
  assert.equal(core.jwtTiming({ exp: 1e12 }, NOW).state, 'invalid_exp', 'milliseconds are not mistaken for seconds');
  assert.equal(core.relative(3 * 86400 + 7200), '3 days 2 h');
});

test('claim rows show the algorithm and readable dates for time claims only', () => {
  const rows = plain(core.jwtRows(core.decodeJwt(token({ sub: '42', exp: NOW / 1000, count: 1700000000 })), NOW));
  assert.deepEqual(rows.map(row => row[0]), ['Algorithm', 'Header typ', 'sub', 'exp', 'count']);
  assert.ok(rows.find(row => row[0] === 'exp')[2], 'exp gets a readable date');
  assert.equal(rows.find(row => row[0] === 'count')[2], '', 'other numbers are not read as dates');
});

test('signature checking is opt-in and works for HMAC and ECDSA with a key used once', async () => {
  const header = { alg: 'HS256', typ: 'JWT' };
  const body = `${b64url(header)}.${b64url({ sub: '1' })}`;
  const key = await webcrypto.subtle.importKey('raw', new TextEncoder().encode('s3cret'), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  const signature = Buffer.from(await webcrypto.subtle.sign('HMAC', key, new TextEncoder().encode(body))).toString('base64url');
  const decoded = core.decodeJwt(`${body}.${signature}`);
  assert.equal((await core.verifyJwt(decoded, 's3cret', webcrypto.subtle)).ok, true);
  assert.equal((await core.verifyJwt(decoded, 'wrong', webcrypto.subtle)).ok, false);
  assert.match((await core.verifyJwt(decoded, '', webcrypto.subtle)).message, /Enter the secret/);

  const pair = await webcrypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify']);
  const esBody = `${b64url({ alg: 'ES256' })}.${b64url({ sub: '2' })}`;
  const esSig = Buffer.from(await webcrypto.subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, pair.privateKey, new TextEncoder().encode(esBody))).toString('base64url');
  const spki = Buffer.from(await webcrypto.subtle.exportKey('spki', pair.publicKey)).toString('base64');
  const pem = `-----BEGIN PUBLIC KEY-----\n${spki}\n-----END PUBLIC KEY-----`;
  assert.equal((await core.verifyJwt(core.decodeJwt(`${esBody}.${esSig}`), pem, webcrypto.subtle)).ok, true);
  assert.match((await core.verifyJwt(core.decodeJwt(`${esBody}.${esSig}`), 'not a pem', webcrypto.subtle)).message, /PEM/);
  assert.match((await core.verifyJwt(core.decodeJwt(`${b64url({ alg: 'none' })}.${b64url({})}.`), 'x', webcrypto.subtle)).message, /can't be checked/);
});

// ---- Data ----

test('pasted data formats are detected, and delimited previews respect quoting and the row limit', () => {
  assert.equal(core.detectDataFormat(''), null);
  assert.equal(core.detectDataFormat('[{"a":1}]'), 'json');
  assert.equal(core.detectDataFormat('a\tb\n1\t2'), 'tsv');
  assert.equal(core.detectDataFormat('name,city\nAda,London'), 'csv');
  assert.equal(core.detectDataFormat('- name: Ada\n  city: London'), 'yaml');
  assert.equal(core.detectDataFormat('name: Ada'), 'yaml');
  assert.deepEqual(plain(core.parseDelimited('a,b\n"x, y","say ""hi"""\r\n3,4').rows), [['a', 'b'], ['x, y', 'say "hi"'], ['3', '4']]);
  const many = core.parseDelimited(Array.from({ length: 300 }, (_, index) => `${index}`).join('\n'), ',', 200);
  assert.equal(many.rows.length, 200);
  assert.equal(many.truncated, true);
  assert.equal(core.parseDelimited('1\n2\n', ',', 2).truncated, false, 'a trailing newline is not a hidden row');
});

// ---- Network ----

test('a typed host is normalised, and URLs, spaces and paths are handled or rejected', () => {
  assert.equal(core.normalizeHost('  Example.COM. '), 'example.com');
  assert.equal(core.normalizeHost('https://github.com/anthropics'), 'github.com');
  assert.equal(core.normalizeHost('[2001:db8::1]'), '2001:db8::1');
  assert.equal(core.normalizeHost('192.168.1.1'), '192.168.1.1');
  for (const bad of ['', '   ', 'exa mple.com', 'a/b', 'user@host', 'x'.repeat(254), 'bad!host', null]) assert.equal(core.normalizeHost(bad), null, String(bad));
  assert.equal(core.isIpAddress('10.0.0.1'), true);
  assert.equal(core.isIpAddress('fe80::1'), true);
  assert.equal(core.isIpAddress('example.com'), false);
});

test('DNS answers that mean the host cannot be reached stop the ping, with a reason', () => {
  const ok = status => ({ status: 'fulfilled', value: { status, records: [] } });
  assert.equal(core.dnsStopReason('example.com', [ok('success'), ok('no_records')]), null);
  assert.equal(core.dnsStopReason('exmaple.com', [ok('nxdomain')]), "exmaple.com doesn't exist. Check the spelling.");
  assert.match(core.dnsStopReason('a.com', [ok('timed_out'), ok('timed_out')]), /timed out/);
  assert.match(core.dnsStopReason('a.com', [ok('resolver_error'), ok('timed_out')]), /resolver couldn't answer/);
  assert.match(core.dnsStopReason('a.com', [{ status: 'rejected', reason: new Error('x') }]), /could not be completed/);
  assert.equal(core.dnsStopReason('a.com', [ok('timed_out'), ok('success')]), null, 'one answer is enough to ping');
});

test('ping results read in plain words, and the report carries jitter and DNS records', () => {
  const reachable = { status: 'reachable', packets_sent: 4, packets_received: 4, packet_loss_percent: 0, latency_ms: { min: 11.2, avg: 12.3, max: 14.9, stddev: 1.27 } };
  assert.deepEqual(plain(core.pingSummary(reachable)), { headline: 'Reachable', tone: 'ok', detail: '4 of 4 replies · 0% loss', note: '' });
  assert.match(core.pingSummary({ status: 'no_reply', packets_sent: 4, packets_received: 0, packet_loss_percent: 100 }).note, /block ping/);
  assert.equal(core.pingSummary({ status: 'permission_denied' }).tone, 'bad');
  assert.equal(core.ms(1.234), '1.23 ms');
  assert.equal(core.ms(null), '—');
  const report = core.reportText({ host: 'example.com', checkedAt: '10:00', ping: reachable, resolver: 'system resolver', dns: [
    { status: 'fulfilled', value: { record_type: 'A', records: ['93.184.215.14'] } },
    { status: 'fulfilled', value: { record_type: 'MX', records: [{ preference: 10, exchange: 'mail.example.com' }] } },
    { status: 'rejected', type: 'TXT' },
  ] });
  assert.match(report, /Ping: Reachable · 4 of 4 replies/);
  assert.match(report, /Jitter 1\.27 ms/);
  assert.match(report, /A: 93\.184\.215\.14/);
  assert.match(report, /MX: 10 mail\.example\.com/);
  assert.match(report, /TXT: lookup failed/);
  assert.match(core.reportText({ host: 'nope.invalid', checkedAt: '10:00', stopReason: "nope.invalid doesn't exist.", dns: [] }), /Ping skipped: nope\.invalid doesn't exist/);
});

test('This Mac shows the active connection first and folds the rest', () => {
  const result = {
    active: { interface: 'en0', link_type: 'wifi', router: '192.168.1.1', dns_servers: ['192.168.1.1'] },
    interfaces: [
      { name: 'lo0', is_up: true, address_count: 1, addresses: [{ family: 'IPv4', address: '127.0.0.1' }] },
      { name: 'en0', is_up: true, address_count: 3, addresses: [{ family: 'IPv6', address: 'fe80::1%en0' }, { family: 'IPv4', address: '192.168.1.20' }, { family: 'IPv6', address: '2001:db8::20' }] },
      { name: 'en1', is_up: false, address_count: 0, addresses: [] },
      { name: 'utun0', is_up: true, address_count: 0, addresses: [] },
    ],
  };
  const summary = core.macSummary(result);
  assert.equal(summary.connection, 'Wi-Fi');
  assert.deepEqual(plain(summary.rows), [['IPv4', '192.168.1.20'], ['Router', '192.168.1.1'], ['DNS servers', '192.168.1.1'], ['IPv6', '2001:db8::20']]);
  assert.deepEqual(plain(summary.others.map(item => item.name)), ['en1', 'utun0'], 'loopback is left out');
  assert.equal(summary.inactiveCount, 2);
  assert.equal(summary.othersLabel, '· 2 inactive (en1, utun0)');
  const mixed = core.macSummary({ ...result, interfaces: [...result.interfaces, { name: 'en7', is_up: true, address_count: 1, addresses: [{ family: 'IPv4', address: '10.0.0.2' }] }] });
  assert.equal(mixed.othersLabel, '· 3 (2 inactive)');
  assert.match(core.macText(summary, result.interfaces), /^Online via Wi-Fi · en0\nIPv4: 192\.168\.1\.20/);
  const offline = core.macSummary({ active: null, interfaces: [] });
  assert.equal(offline.connection, null);
  assert.equal(core.macText(offline, []), 'No active connection');
  assert.equal(core.macSummary({ active: { interface: 'en5', link_type: 'wired', router: null, dns_servers: [] }, interfaces: [] }).connection, 'Ethernet');
});
