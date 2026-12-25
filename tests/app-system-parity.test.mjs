import assert from 'node:assert/strict';
import test from 'node:test';
import { openApp, assertInert, liveMarkup, HOSTILE } from './helpers/system-parity-page.mjs';

// The redesigned System pages (ui/wire/system-tools.js: System overview, Startup items, Security check) and Network
// diagnostics (ui/wire/developer.js), run from the shipped bundle on a stand-in page. They are the new homes of what the
// parked tests of the 1.0.190 pages asserted (legacy/tests/new-system-tools-ui, system-overview-ui, process-manager-ui,
// network-diagnostics-ui): what is read on open, what a press does, what a locked Mac may read, and that a name the
// Mac or a DNS server hands over is shown as text. Ledger: docs/parity/test-migration/node-shell-settings-security.md.
const json = (body, status = 200) => ({ ok: status < 400, status, json: async () => body });
const routes = table => async (path, init = {}) => {
  const handler = table[`${init.method || 'GET'} ${path.split('?')[0]}`];
  return handler ? handler(path, init) : json({ detail: 'Not found.' }, 404);
};
const hex = (seed, length = 32) => seed.repeat(length).slice(0, length);
const counted = app => app.seen.bar.btns.length + (app.html().match(/<button\b[^>]*class="btn\b/g) || []).length;

/* ── Startup items ── */
const startupItem = (seed, name, extra = {}) => ({ id: hex(seed), label: `com.example.${seed}`, name, publisher: 'Example Inc.', scope: 'user', enabled: true, loaded: true, broken: false, switchable: true, program: `/Applications/${name}.app/Contents/MacOS/helper`, ...extra });
const startupList = () => ({ items: [startupItem('a', 'Google Updater'), startupItem('b', 'Zoom updater'), startupItem('c', 'com.example.helper', { broken: true, publisher: null, program: null }),
  startupItem('d', 'Adobe Creative Cloud', { scope: 'all' }), startupItem('e', 'Microsoft AutoUpdate', { scope: 'all', enabled: false, publisher: null })], checkedAt: Date.now() / 1000 });
const row = (app, id) => app.html().match(new RegExp(`<div class="srow[^>]*data-su="${id}"[^>]*>`))?.[0] || '';

test('Startup items reads the list on open, groups it by who it starts for, and has no button of its own', async () => {
  const app = openApp({ fetch: routes({ 'GET /api/startup-items': () => json(startupList()) }), native: { security_settings_open: () => null } });
  assert.equal(app.open('startup_items'), 'startup');
  await app.settle();
  assert.deepEqual(app.requests.map(r => `${r.method} ${r.path}`), ['GET /api/startup-items']);
  const html = app.html();
  assert.match(html, />5 items · 4 on</);
  const [user, all] = html.split('<div class="scard"').slice(1);
  assert.match(user, /<h2>Your login<\/h2>/);
  assert.equal((user.match(/class="srow/g) || []).length, 3);
  assert.match(all, /<h2>All users · asks for your password<\/h2>/);
  assert.equal((all.match(/class="srow/g) || []).length, 2);
  assert.match(html, /<b>com\.example\.helper<\/b><span[^>]*>Its program is missing<\/span><\/span><span class="chip-warn">Broken<\/span>/);
  assert.equal(app.seen.bar.status, 'Switch changes apply at once.');
  assert.equal(counted(app), 0, 'Startup items: no counted button, no Load or Refresh');
  // The one link is in the text and opens the Login Items pane.
  assert.match(html, /<a class="link" data-mfli>Open Login Items in System Settings<\/a>/);
  await app.press({ 'data-mfli': '' });
  assert.deepEqual(app.invokes.at(-1), { command: 'security_settings_open', args: { pane: 'login-items' } });
});

test('without the desktop shell Startup items says where Login Items are instead of offering a link that cannot work', async () => {
  const app = openApp({ fetch: routes({ 'GET /api/startup-items': () => json(startupList()) }) });
  app.open('startup_items');
  await app.settle();
  assert.doesNotMatch(app.html(), /data-mfli/);
  assert.match(app.html(), /They are in System Settings › General › Login Items\./);
});

test('a startup switch moves at once, keeps the answer on success and goes back on failure', async () => {
  let answer = null;
  const app = openApp({ fetch: routes({ 'GET /api/startup-items': () => json(startupList()) }), native: { startup_item_set: args => new Promise((resolve, reject) => { answer = { resolve, reject, args }; }) } });
  app.open('startup_items');
  await app.settle();
  const id = hex('a');
  assert.match(row(app, id), /aria-checked="true" tabindex="0"/);
  app.press({ 'data-su': id });
  await app.settle();
  assert.match(row(app, id), /aria-checked="false" aria-disabled="true"/, 'off straight away, and locked while macOS answers');
  assert.deepEqual({ ...answer.args }, { itemId: id, enabled: false });
  answer.reject('macOS did not allow this change.');
  await app.settle();
  assert.match(row(app, id), /aria-checked="true" tabindex="0"/, 'back on after the failure');
  assert.deepEqual([app.seen.bar.status, app.seen.bar.cls], ['macOS did not allow this change.', 'bad']);
  app.press({ 'data-su': id });
  await app.settle();
  answer.resolve({ ...startupList().items[0], enabled: false, loaded: false });
  await app.settle();
  assert.match(row(app, id), /aria-checked="false" tabindex="0"/);
  assert.match(app.html(), />5 items · 3 on</);
  assert.deepEqual([app.seen.bar.status, app.seen.bar.cls], ['Google Updater is off.', '']);
});

test('a startup item that cannot be switched is never sent, and an answer for another item never sticks', async () => {
  const list = startupList(); list.items[1].switchable = false;
  const app = openApp({ fetch: routes({ 'GET /api/startup-items': () => json(list) }), native: { startup_item_set: () => ({ ...list.items[0], id: hex('0') }) } });
  app.open('startup_items');
  await app.settle();
  assert.equal(row(app, hex('b')), '', 'no switch is drawn for it');
  assert.match(app.html(), /Example Inc\. · can’t be switched here/);
  app.press({ 'data-su': hex('b') });
  await app.settle();
  assert.equal(app.invokes.length, 0);
  app.press({ 'data-su': hex('a') });
  await app.settle();
  assert.equal(app.invokes.length, 1);
  assert.match(row(app, hex('a')), /aria-checked="true" tabindex="0"/, 'the switch goes back');
  assert.deepEqual([app.seen.bar.status, app.seen.bar.cls], ['OfficeKit returned an unexpected answer. Try again.', 'bad']);
});

test('a list the API should not have sent is refused whole, and the page says nothing was changed', async () => {
  const list = startupList(); list.items[0].command = 'launchctl';
  const app = openApp({ fetch: routes({ 'GET /api/startup-items': () => json(list) }) });
  app.open('startup_items');
  await app.settle();
  assert.match(app.html(), /<div class="card"><b>OfficeKit returned an unexpected answer\. Try again\.<\/b><\/div>/);
  assert.doesNotMatch(app.html(), /class="srow/);
  assert.equal(app.seen.bar.status, 'Nothing was changed.');
});

/* ── Security check ── */
const securityItems = () => [
  { id: 'firewall', state: 'off', detail: 'Incoming connections aren’t filtered.', version: null },
  { id: 'filevault', state: 'on', detail: 'The startup disk is encrypted.', version: null },
  { id: 'gatekeeper', state: 'on', detail: 'Only apps from trusted developers open without a warning.', version: null },
  { id: 'sip', state: 'off', detail: 'System files aren’t protected.', version: null },
  { id: 'xprotect', state: 'current', detail: 'Malware definitions 5293, updated 3 days ago.', version: '5293' },
  { id: 'auto-security-updates', state: 'on', detail: 'Security responses and system files install automatically.', version: null },
];
const securityStatus = (items = securityItems()) => ({ checkedAt: Date.now() / 1000, items, onCount: items.filter(item => ['on', 'current'].includes(item.state)).length, attentionCount: items.filter(item => ['off', 'outdated'].includes(item.state)).length });

test('Security check reads on open, offers Open Settings only where a pane exists, and has no button of its own', async () => {
  const app = openApp({ fetch: routes({ 'GET /api/security-status': () => json(securityStatus()) }), native: { security_settings_open: () => null } });
  assert.equal(app.open('security_check'), 'mf-security');
  await app.settle();
  const html = app.html();
  assert.match(html, />4 of 6<\/span><span class="muted">protections are on\. <b[^>]*>2 need attention\.<\/b>/);
  assert.match(html, /Checked just now · <a class="link" data-mfagain>Check again<\/a>/);
  assert.equal(app.seen.bar.status, 'Nothing was changed.');
  assert.deepEqual([...html.matchAll(/data-mfset="([^"]+)"/g)].map(m => m[1]), ['firewall'], 'firewall only: SIP has no Settings pane');
  assert.match(html, /System files aren’t protected\.<\/span><\/span><span class="chip-warn">[^<]+<\/span><span class="faint"[^>]*>Can only be turned on from macOS Recovery/);
  assert.equal(counted(app), 0, 'Security check: no counted button');
  await app.press({ 'data-mfset': 'firewall' });
  assert.deepEqual(app.invokes.at(-1), { command: 'security_settings_open', args: { pane: 'firewall' } });
  await app.press({ 'data-mfset': 'sip' });
  assert.equal(app.invokes.length, 1, 'an item without a pane opens nothing');
  await app.press({ 'data-mfagain': '' });
  await app.settle();
  assert.equal(app.requests.filter(r => r.path === '/api/security-status').length, 2, 'Check again reads it once more');
});

test('a security answer whose counts do not add up is not shown as a result', async () => {
  const status = securityStatus(); status.onCount = 6;
  const app = openApp({ fetch: routes({ 'GET /api/security-status': () => json(status) }) });
  app.open('security_check');
  await app.settle();
  assert.match(app.html(), /<b>OfficeKit returned an unexpected answer\. Try again\.<\/b> <a class="link" data-mfagain>Check again<\/a>/);
  assert.doesNotMatch(app.html(), /protections are on/);
});

/* ── System overview ── */
const GIB = 1024 ** 3;
const metrics = {
  cpu_percent: 31.4, memory_percent: 85, load_average: [35.31, 20, 10], uptime_seconds: 3 * 86400 + 4 * 3600 + 59,
  memory: { total_bytes: 32 * GIB, used_bytes: Math.round(27.3 * GIB) }, memory_pressure: 'normal',
  swap: { used_bytes: Math.round(1.4 * GIB), total_bytes: 2 * GIB, percent: 70 }, disk: { used_bytes: 451e9, total_bytes: 494e9 },
  cpu_topology: { model: 'Apple M1 Max', performance_cores: 8, efficiency_cores: 2 }, gpu: { core_count: 24 },
  battery: { percent: 84.4, power_source: 'ac', state: 'charged', cycle_count: 312, health_percent: 92 },
};
const info = { os_name: 'macOS', os_version: '15.5', architecture: 'arm64', model_name: 'MacBook Pro (16-inch, 2021)', logical_cpu_count: 10, physical_cpu_count: 10, memory_total_bytes: 32 * GIB, memory_total_gb: 32 };
const processes = apps => ({ applications: apps });
const overview = (apps, extra = {}) => routes({
  'GET /api/system/metrics': () => json(metrics), 'GET /api/system/info': () => json(info), 'GET /api/system/resources': () => json({ optimal_workers: 6 }),
  'GET /api/system/processes': () => json(processes(apps)), ...extra,
});
const APPS = [
  { name: 'Safari', pid: 502, cpu_percent: 12.2, memory_bytes: 2.4 * GIB, process_count: 9, is_killable: true },
  { name: 'Finder', pid: 310, cpu_percent: 1, memory_bytes: 0.5 * GIB, process_count: 1, is_killable: false },
  { name: 'Odd', pid: 77, cpu_percent: 0.5, memory_bytes: 0.2 * GIB, process_count: 1 },
  { name: 'NoPid', pid: null, cpu_percent: 0.5, memory_bytes: 0.2 * GIB, process_count: 1, is_killable: true },
];

test('System overview loads on open with one counted button and no Show, Load or Refresh control', async () => {
  const app = openApp({ fetch: overview(APPS) });
  assert.equal(app.open('system_info'), 'system-monitor');
  await app.settle();
  const read = [...new Set(app.requests.map(r => r.path.split('?')[0]))].sort();
  assert.deepEqual(read, ['/api/system/info', '/api/system/metrics', '/api/system/processes', '/api/system/resources']);
  assert.ok(app.requests.every(r => r.method === 'GET'), 'opening the page changes nothing');
  assert.deepEqual(app.labels(), ['Copy summary']);
  assert.equal(counted(app), 1);
  const html = app.html();
  assert.doesNotMatch(html, /<details|Load summary|Refresh|Redacted system summary/);
  for (const label of ['What’s using your Mac', 'For this Mac', 'This Mac', 'Free up space', 'CPU', 'Memory', 'Energy', 'No serial number, user name or network details.']) assert.ok(html.includes(label), label);
  // The tiles are the 1.0.190 model's, drawn here.
  assert.match(html, /<span id="sm-cpu">31<\/span><small>%<\/small>/);
  assert.match(html, /<span id="sm-mem">27\.3<\/span><small>of 32 GB<\/small>/);
  assert.match(html, /<div class="big">43<small>GB free<\/small><\/div><div class="sub">91% full · <a class="link" data-tool="storage_analyzer">Free up space<\/a>/);
  assert.match(html, /title="[^"]*Suggested concurrent jobs: 6/);
});

test('System Information and CPU & Memory Overview both open the one System overview page', () => {
  const app = openApp();
  assert.deepEqual(['system_info', 'system_resources'].map(id => app.inside(`SPECS[${JSON.stringify(id)}].custom`)), ['system-monitor', 'system-monitor']);
});

test('Quit is offered only for an app macOS lets OfficeKit quit, asks first, and sends that one pid without force', async () => {
  const sent = [];
  const app = openApp({ fetch: overview(APPS, { 'POST /api/system/processes/terminate': (path, init) => { sent.push(JSON.parse(init.body)); return json({ ok: true }); } }) });
  app.open('system_info');
  await app.settle();
  const quits = [...app.html().matchAll(/<a class="link" data-quit="([^"]*)" data-name="([^"]*)"/g)].map(m => [m[1], m[2]]);
  assert.deepEqual(quits, [['502', 'Safari']], 'Finder (protected), an app with no answer and an app with no pid have no Quit');
  app.press({ 'data-quit': '502', 'data-name': 'Safari' });
  assert.equal(sent.length, 0, 'the press only asks');
  assert.match(app.seen.sheets.at(-1), /<h2>Quit Safari\?<\/h2><p class="sub">Any unsaved changes in Safari may be lost\.<\/p>/);
  assert.match(app.seen.sheets.at(-1), /<button class="btn" data-act="close">Cancel<\/button><button class="btn primary" id="so-quit">Quit<\/button>/);
  app.find('#so-quit').onclick();
  await app.settle();
  assert.deepEqual(sent, [{ pid: 502, force: false }]);
  assert.equal(app.seen.bar.status, 'Safari quit.');
});

test('a pid that is not a real app never reaches the API', async () => {
  const sent = [];
  const app = openApp({ fetch: overview(APPS, { 'POST /api/system/processes/terminate': (path, init) => { sent.push(JSON.parse(init.body)); return json({ detail: 'This process is protected.' }, 403); } }) });
  app.open('system_info');
  await app.settle();
  for (const pid of ['1', '0', '-5', 'abc', '2.5']) {
    app.press({ 'data-quit': pid, 'data-name': 'kernel' });
    app.find('#so-quit').onclick();
    await app.settle();
  }
  assert.deepEqual(sent, [], 'pid 1 and below, and anything that is not a whole number, are refused before the request');
  app.press({ 'data-quit': '502', 'data-name': 'Safari' });
  app.find('#so-quit').onclick();
  await app.settle();
  assert.deepEqual(sent, [{ pid: 502, force: false }]);
  // What the page says after a refusal is a recorded gap (ledger: the refusal is cleared by the read that follows it).
});

/* ── A locked Mac ── */
test('on a locked Mac the paid system pages read nothing and change nothing', async () => {
  const all = routes({ 'GET /api/startup-items': () => json(startupList()), 'GET /api/security-status': () => json(securityStatus()), 'POST /api/network/dns': () => json({}), 'POST /api/network/ping': () => json({}) });
  for (const state of ['locked', 'expired', 'revoked', 'removed', 'checking', 'no-such-state']) {
    const app = openApp({ lic: state, fetch: all, native: { startup_item_set: () => null, security_settings_open: () => null } });
    for (const id of ['startup_items', 'security_check']) {
      app.open(id);
      await app.settle();
      assert.deepEqual(app.requests, [], `${id} while ${state}`);
      assert.doesNotMatch(app.html(), /class="srow/);
      // While the licence is still being checked the page is held but not yet marked (ui/proto/core.js needsKey).
      if (state === 'checking') assert.doesNotMatch(app.html(), /is part of the full version/);
      else assert.match(app.html(), /is part of the full version/);
    }
    app.press({ 'data-su': hex('a') });
    app.press({ 'data-mfagain': '' });
    app.open('network_dns');
    app.inside("NW.host='example.com'");
    app.seen.bar.btns.find(b => b.p).fn();
    await app.settle();
    assert.deepEqual([app.requests, app.invokes], [[], []], `a press while ${state}`);
  }
  // The same presses on an activated Mac do read: the check above is not passing because nothing is wired.
  const open = openApp({ lic: 'active', fetch: all });
  open.open('startup_items');
  await open.settle();
  assert.equal(open.requests.length, 1);
});

/* ── Network diagnostics ── */
const dnsAnswer = (body, records) => ({ hostname: body.hostname, record_type: body.record_type, status: records.length ? 'success' : 'no_records', records, truncated: false, nameserver: body.nameserver ?? null, duration_ms: 5 });
const pingAnswer = body => ({ target: body.target, status: 'reachable', packets_sent: body.count, packets_received: body.count, packet_loss_percent: 0, latency_ms: { min: 1, avg: 2, max: 3, stddev: 0.5 } });
const network = (txt = ['v=spf1 -all']) => routes({
  'POST /api/network/dns': (path, init) => { const body = JSON.parse(init.body); return json(dnsAnswer(body, body.record_type === 'TXT' ? txt : body.record_type === 'A' ? ['93.184.216.34'] : [])); },
  'POST /api/network/ping': (path, init) => json(pingAnswer(JSON.parse(init.body))),
});
const check = async (app, host) => { app.inside(`NW.host=${JSON.stringify(host)}`); app.seen.bar.btns.find(b => b.p).fn(); await app.settle(); };

test('the three network tools open the one Network diagnostics page: a host field, two tabs and one action', async () => {
  const app = openApp({ fetch: network() });
  for (const id of ['network_diagnostics', 'network_dns', 'network_ping', 'network_interfaces']) assert.equal(app.inside(`SPECS[${JSON.stringify(id)}].custom`), 'network', id);
  assert.equal(app.open('network_dns'), 'network');
  assert.deepEqual([...app.html().matchAll(/data-nw-tab="([^"]+)"/g)].map(m => m[1]), ['Check a host', 'This Mac']);
  assert.match(app.html(), /<button role="tab" aria-selected="true" tabindex="0" data-nw-tab="Check a host">/);
  assert.equal((app.html().match(/<input\b/g) || []).length, 1, 'one host field; the options stay folded');
  assert.deepEqual(app.labels(), ['Check']);
  assert.deepEqual(app.requests, [], 'nothing is sent until Check is pressed');
  await check(app, 'https://example.com:443/path?x=1');
  assert.deepEqual(app.requests.map(r => `${r.path} ${r.body.record_type || r.body.target}`), ['A', 'AAAA', 'CNAME', 'NS', 'MX', 'TXT'].map(t => `/api/network/dns ${t}`).concat('/api/network/ping example.com'));
  assert.ok(app.requests.every(r => (r.body.hostname || r.body.target) === 'example.com'), 'only the host leaves, not the address that was pasted');
  assert.deepEqual(app.labels(), ['Copy report', 'Check again']);
  assert.ok(counted(app) <= 3);
});

test('Network interfaces opens on This Mac and reads it with addresses, which never leave this Mac', async () => {
  const address = { family: 'IPv4', address: '192.168.1.2', netmask: '255.255.255.0', broadcast: '192.168.1.255' };
  const app = openApp({ fetch: routes({ 'POST /api/network/interfaces': () => json({ include_addresses: true, privacy_notice: 'Contains local IP addresses. Copy or export only the addresses you select.',
    interfaces: [{ name: 'en0', is_up: true, address_count: 1, addresses_hidden: false, addresses: [address] }], truncated: false, active: { interface: 'en0', link_type: 'wifi', router: '192.168.1.1', dns_servers: ['192.168.1.1'] } }) }) });
  app.open('network_interfaces', { n: 'Network Interfaces' });
  await app.settle();
  assert.match(app.html(), /<button role="tab" aria-selected="true" tabindex="0" data-nw-tab="This Mac">/);
  assert.deepEqual(app.requests.map(r => [r.path, r.body]), [['/api/network/interfaces', { include_addresses: true }]]);
  assert.deepEqual(app.labels(), ['Copy all']);
  // The card is drawn from the answer: the connection, then its addresses, each with its own Copy.
  const card = app.added('#v-tool .tool');
  assert.match(card, /<h2>Online via Wi-Fi · en0<\/h2>/);
  assert.match(card, /<span>Router<\/span><b class="mono">192\.168\.1\.1<\/b><button class="row-act" data-nw-copy="Router" data-val="192\.168\.1\.1">Copy<\/button>/);
});

test('the record types and the three resolver presets are offered in Options, and a preset only fills the IP box', async () => {
  const app = openApp({ fetch: network() });
  app.open('network_dns');
  app.press({ 'data-nw': 'opt' });
  const html = app.html();
  for (const label of ['All record types', 'A · IPv4 address', 'AAAA · IPv6 address', 'CNAME · alias', 'NS · name servers', 'MX · mail server', 'TXT · text record', 'SPF · who may send email', 'DKIM · email signing key']) assert.ok(html.includes(label), label);
  for (const label of ['System resolver', 'Cloudflare · 1.1.1.1', 'Google · 8.8.8.8', 'OpenDNS · 208.67.222.222']) assert.ok(html.includes(label), label);
  assert.doesNotMatch(html, /id="nw-sel"/, 'the DKIM selector shows only for DKIM');
  app.view.onchange({ target: { dataset: { nwo: 'resolver' }, value: 'OpenDNS · 208.67.222.222' } });
  assert.match(app.html(), /<input id="nw-srv" data-nwi="server" maxlength="45" value="208\.67\.222\.222"/);
  assert.deepEqual(app.requests, [], 'choosing a preset sends nothing');
  await check(app, 'example.com');
  assert.ok(app.requests.filter(r => r.path === '/api/network/dns').every(r => r.body.nameserver === '208.67.222.222'));
  app.press({ 'data-nw': 'opt' });
  app.view.onchange({ target: { dataset: { nwo: 'type' }, value: 'DKIM · email signing key' } });
  assert.match(app.html(), /id="nw-sel"/);
  const before = app.requests.length;
  await check(app, 'example.com');
  assert.equal(app.requests.length, before, 'DKIM without a selector is not sent');
  assert.match(app.html(), /Enter the DKIM selector in Options\./);
});

test('bad input is refused before anything is sent, in the words the old page used', async () => {
  const app = openApp({ fetch: network() });
  app.open('network_dns');
  await check(app, '   ');
  assert.match(app.html(), /Enter a host name such as example\.com, or an IP address\./);
  for (const [field, value, message] of [['count', '11', 'Ping count must be a whole number from 1 to 10.'], ['count', '2.5', 'Ping count must be a whole number from 1 to 10.'],
    ['timeout', '9', 'Timeout must be from 0.2 to 5 seconds.'], ['server', 'dns.google', 'The DNS server must be an IPv4 or IPv6 address.']]) {
    const saved = app.inside(`NW.o.${field}`);
    app.inside(`NW.o.${field}=${JSON.stringify(value)}`);
    await check(app, 'example.com');
    assert.ok(app.html().includes(message), message);
    app.inside(`NW.o.${field}=${JSON.stringify(saved)}`);
  }
  assert.deepEqual(app.requests, []);
});

/* ── Names and text the Mac, the API or a DNS server hand over are shown as text ── */
const hostileRuns = {
  'Startup items: name, publisher and label': async options => {
    const list = { items: HOSTILE.map((text, i) => startupItem('abcd'[i], text, { publisher: text, label: text, scope: i % 2 ? 'all' : 'user', switchable: i !== 3 })), checkedAt: Date.now() / 1000 };
    const app = openApp({ ...options, fetch: routes({ 'GET /api/startup-items': () => json(list) }), native: { startup_item_set: () => { throw HOSTILE[0]; } } });
    app.open('startup_items'); await app.settle();
    app.press({ 'data-su': hex('a') }); await app.settle();
    return [app.html(), app.seen.bar.status];
  },
  'Startup items: the API error message': async options => {
    const app = openApp({ ...options, fetch: routes({ 'GET /api/startup-items': () => json({ detail: HOSTILE[0] }, 409) }) });
    app.open('startup_items'); await app.settle();
    return [app.html()];
  },
  'Security check: each reading\'s detail, and the API error message': async options => {
    const items = securityItems().map((item, i) => ({ ...item, detail: HOSTILE[i % HOSTILE.length] }));
    const app = openApp({ ...options, fetch: routes({ 'GET /api/security-status': () => json(securityStatus(items)) }), native: { security_settings_open: () => { throw HOSTILE[1]; } } });
    app.open('security_check'); await app.settle();
    const drawn = app.html();
    await app.press({ 'data-mfset': 'firewall' });
    const failed = openApp({ ...options, fetch: routes({ 'GET /api/security-status': () => json({ detail: HOSTILE[0] }, 500) }) });
    failed.open('security_check'); await failed.settle();
    return [drawn, app.html(), app.seen.bar.status, failed.html()];
  },
  'System overview: app names, the Mac\'s model and chip, the Quit question and the refusal': async options => {
    const apps = HOSTILE.map((name, i) => ({ name, pid: 600 + i, cpu_percent: 5, memory_bytes: 9 * GIB, process_count: 2, is_killable: true }));
    const app = openApp({ ...options, fetch: routes({ 'GET /api/system/metrics': () => json({ ...metrics, memory_pressure: 'warning', cpu_topology: { model: HOSTILE[0] } }), 'GET /api/system/info': () => json({ ...info, model_name: HOSTILE[1], os_version: HOSTILE[2] }),
      'GET /api/system/processes': () => json(processes(apps)), 'POST /api/system/processes/terminate': () => json({ detail: HOSTILE[0] }, 403) }) });
    app.open('system_info'); await app.settle();
    const drawn = app.html(), sheets = [];
    for (const [i, name] of HOSTILE.entries()) { app.press({ 'data-quit': String(600 + i), 'data-name': name }); sheets.push(app.seen.sheets.at(-1)); }
    app.find('#so-quit').onclick(); await app.settle();
    return [drawn, ...sheets, app.html(), app.seen.bar.status];
  },
  'Network diagnostics: TXT records, MX names, the host and the ping failure': async options => {
    const app = openApp({ ...options, fetch: routes({
      'POST /api/network/dns': (path, init) => { const body = JSON.parse(init.body); return json(dnsAnswer(body, body.record_type === 'TXT' ? HOSTILE : body.record_type === 'MX' ? [{ preference: 1, exchange: HOSTILE[0] }] : body.record_type === 'NS' ? [HOSTILE[1]] : [])); },
      'POST /api/network/ping': () => json({ detail: HOSTILE[0] }, 500) }) });
    app.open('network_dns'); await check(app, 'example.com');
    const drawn = app.html();
    app.press({ 'data-nw': 'explain' });
    const explained = app.html();
    await check(app, HOSTILE[0]);
    return [drawn, explained, app.html(), app.seen.bar.status];
  },
  'Network diagnostics, This Mac: interface names and the read failure': async options => {
    const app = openApp({ ...options, fetch: routes({ 'POST /api/network/interfaces': () => json({ include_addresses: true, privacy_notice: HOSTILE[0],
      interfaces: [{ name: 'en0', is_up: true, address_count: 0, addresses_hidden: false, addresses: [] }, ...HOSTILE.map(name => ({ name, is_up: false, address_count: 0, addresses_hidden: false, addresses: [] }))], truncated: false,
      active: { interface: HOSTILE[0], link_type: 'wifi', router: null, dns_servers: [] } }) }) });
    app.open('network_interfaces'); await app.settle();
    const mac = app.added('#v-tool .tool');
    app.press({ 'data-nw': 'others' });
    const others = app.added('#v-tool .tool');
    const failed = openApp({ ...options, fetch: routes({ 'POST /api/network/interfaces': () => json({ detail: HOSTILE[0] }, 500) }) });
    failed.open('network_interfaces'); await failed.settle();
    return [app.html(), mac, others, failed.added('#v-tool .tool')];
  },
};

for (const [what, run] of Object.entries(hostileRuns)) {
  test(`shown as text, never as markup — ${what}`, async () => {
    const written = await run({});
    assert.ok(written.join('').includes('&lt;img src=x onerror=alert(1)&gt;'), 'the hostile value reached the page, escaped');
    for (const [i, html] of written.entries()) assertInert(String(html), `${what} #${i}`);
    // The same run with the escaper taken out goes red: the check above can fail.
    const raw = await run({ withoutEscaping: true });
    assert.throws(() => { for (const html of raw) assertInert(String(html)); }, /a payload became a live/);
  });
}

test('the markup reader sees what a browser would: quoted values are text, unquoted payloads are live', () => {
  assert.deepEqual(liveMarkup('<a class="link" data-tip="x\' onfocus=\'alert(1)">x</a>'), { tags: ['a'], attributes: ['class', 'data-tip'] });
  assert.throws(() => assertInert('<b><img src=x onerror=alert(1)></b>'), /live handler/);
  assert.throws(() => assertInert('<span title="x" onmouseover="alert(1)">'), /live handler/);
  assert.throws(() => assertInert("<span title='x' onfocus='alert(1)'>"), /live handler/);
  assert.throws(() => assertInert('<p>"><script>alert(1)</script></p>'), /live <script>/);
  assert.doesNotThrow(() => assertInert('<p>&lt;img src=x onerror=alert(1)&gt; x&quot; onmouseover=&quot;alert(1) x\' onfocus=\'alert(1)</p>'));
});
