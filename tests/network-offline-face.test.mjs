import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';
import vm from 'node:vm';

// When the internet does not answer, the Network menu bar item turns red and worried and says "Offline" (approved
// mock network-offline-face, owner 2027-01-02). The shell's check is src-tauri/src/network_reach.rs.
const read = f => fs.readFileSync(new URL(`../${f}`, import.meta.url), 'utf8');
const plain = v => JSON.parse(JSON.stringify(v));

// The 1.0.190 drawer code in a sandbox. `answers` are what the shell's network_reach returns, one per call; a function
// answer is called (to hold a check open).
function workspace(answers = [], { realPublish = false } = {}) {
  const calls = [];
  const ctx = {
    window: {}, published: 0, calls, clearTimeout, setTimeout: () => 0, document: { getElementById: () => null, addEventListener() {} }, // no Quick stats panel here
    tauriInvoke: () => async (name) => {
      calls.push(name);
      if (name !== 'network_reach') return undefined;
      const a = answers.shift();
      if (a instanceof Error) throw a;
      return typeof a === 'function' ? a() : a;
    },
  };
  const W = vm.runInNewContext(`${read('assets/officekit-workspace.js')};
    ${realPublish ? '' : 'officekitPublishMenuDrawers = async () => { published += 1; };'}
    ({ next: officekitNextNetworkReach, due: officekitNetworkReachDue, refresh: officekitRefreshNetworkReach,
       words: officekitNetworkReachWords, fullCheck: officekitRunMenuNetworkHealthCheck, build: officekitBuildDrawers, update: officekitUpdateDrawers, apply: officekitApplyMenuStats,
       get reach() { return officekitNetworkReach; }, set reach(v) { officekitNetworkReach = v; },
       get health() { return officekitMenuNetworkHealth; }, set health(v) { officekitMenuNetworkHealth = v; },
       get checkedAt() { return officekitNetworkCheckedAt; }, set checkedAt(v) { officekitNetworkCheckedAt = v; },
       set network(on) { officekitMenuStats = { ...officekitMenuStats, network: on }; } })`, ctx);
  return { W, ctx };
}

const start = { state: 'online', misses: 0, at: 0, checked: 0, busy: false, gen: 0 };
const data = { cpu_percent: 5, memory_percent: 40, storage_percent: 30, upload_bytes_per_second: 0, download_bytes_per_second: 0, captured_at: '2027-01-02T10:00:00Z' };
const apps = { cpu: [], memory: [], gpu: [] };
const tick = () => new Promise(resolve => setImmediate(resolve));

test('two misses in a row turn it offline; one answer turns it back', () => {
  const { W } = workspace();
  let r = W.next(start, 'no_internet', 1);
  assert.equal(r.state, 'online', 'one miss is not yet offline');
  assert.equal(r.misses, 1);
  r = W.next(r, 'no_internet', 2);
  assert.equal(r.state, 'no_internet');
  r = W.next(r, 'no_network', 3);
  assert.equal(r.state, 'no_network', 'it says which');
  r = W.next(r, 'online', 4);
  assert.deepEqual(plain(r), { ...start, at: 4, checked: 4 });
  // An answer the shell could not give changes nothing but when it asked: not the "Checked" time.
  for (const bad of [null, undefined, 'offline', 7]) assert.deepEqual(plain(W.next({ ...start, misses: 1, checked: 5 }, bad, 9)), { ...start, misses: 1, at: 9, checked: 5 });
});

test('it asks every 30 s, every 10 s after a miss, and never twice at once', () => {
  const { W } = workspace();
  assert.equal(W.due({ ...start, at: 0 }, 29999), false);
  assert.equal(W.due({ ...start, at: 0 }, 30000), true);
  assert.equal(W.due({ ...start, misses: 1, at: 0 }, 10000), true);
  assert.equal(W.due({ ...start, misses: 1, at: 0 }, 9999), false);
  assert.equal(W.due({ ...start, busy: true, at: 0 }, 99999), false);
});

test('the drawer loop starts the check: once while the Network item is on, never while it is off', async () => {
  const { W, ctx } = workspace(['online', 'online'], { realPublish: true });
  W.network = false;
  await W.update(data); await tick();
  assert.deepEqual(ctx.calls.filter(c => c === 'network_reach'), [], 'nothing is sent while the Network item is off');
  W.network = true;
  await W.update(data); await tick();
  await W.update(data); await tick();
  assert.deepEqual(ctx.calls.filter(c => c === 'network_reach'), ['network_reach'], 'a second update within 30 s does not ask again');
  assert.ok(ctx.calls.includes('menu_drawers_update'));
});

test('it redraws only when the state changes, and a failed call changes nothing', async () => {
  const { W, ctx } = workspace(['no_internet', 'no_internet', 'online', new Error('no shell')]);
  W.network = true;
  await W.refresh(1e9);
  assert.equal(W.reach.state, 'online'); assert.equal(ctx.published, 0, 'one miss: no redraw');
  W.reach = { ...W.reach, at: 0 }; await W.refresh(1e9);
  assert.equal(W.reach.state, 'no_internet'); assert.equal(ctx.published, 1);
  W.reach = { ...W.reach, at: 0 }; await W.refresh(1e9);
  assert.equal(W.reach.state, 'online'); assert.equal(ctx.published, 2);
  W.reach = { ...W.reach, at: 0 }; await W.refresh(1e9);
  assert.equal(W.reach.state, 'online', 'a failed call changes nothing'); assert.equal(W.reach.busy, false);
  assert.equal(ctx.calls.length, 4);
});

test('a change of state makes the panel’s last full check out of date', async () => {
  const { W } = workspace(['no_internet', 'no_internet']);
  W.network = true; W.health = { headline: 'Connection looks healthy' }; W.checkedAt = 123;
  await W.refresh(1e9);
  assert.deepEqual(plain(W.health), { headline: 'Connection looks healthy' }, 'one miss changes nothing');
  W.reach = { ...W.reach, at: 0 }; await W.refresh(1e9);
  assert.equal(W.health, null);
  assert.equal(W.checkedAt, 0, 'opening the panel runs the full check again');
});

test('a full check already running when the state changes does not write its older answer back', async () => {
  let release;
  const { W, ctx } = workspace(['no_internet', 'no_internet']);
  ctx.officekitApiUrl = path => path;
  ctx.fetch = () => new Promise(resolve => { release = () => resolve({ ok: true, json: async () => ({}) }); });
  W.network = true;
  const full = W.fullCheck();
  await tick();
  assert.equal(W.health.headline, 'Network check in progress');
  await W.refresh(1e9);
  W.reach = { ...W.reach, at: 0 }; await W.refresh(1e9);
  assert.equal(W.reach.state, 'no_internet');
  release(); await full;
  assert.equal(W.health, null, 'not "looks healthy" under "No internet"');
  assert.equal(W.checkedAt, 0, 'so opening the panel checks again');
});

test('turning the item off forgets an offline state, and an answer that comes after is dropped', async () => {
  let release;
  const held = () => new Promise(resolve => { release = () => resolve('no_internet'); });
  const { W } = workspace([held]);
  W.apply({ network: true });
  W.reach = { ...W.reach, state: 'no_internet', misses: 2, checked: 1 };
  const asking = W.refresh(1e9);
  await tick();
  W.apply({ network: false });
  assert.equal(W.reach.state, 'online', 'off forgets Offline, so Settings and the launcher never show an old one');
  release(); await asking;
  assert.equal(W.reach.state, 'online', 'the late answer is for nobody');
  assert.equal(W.reach.misses, 0); assert.equal(W.reach.busy, false);
  W.apply({ network: true });
  const net = plain(W.build(data, apps, {})).drawers.find(d => d.id === 'net');
  assert.equal('offline' in net, false, 'back on, it does not flash the old red state');
});

test('offline, the Network drawer says Offline and the panel says which and when, instead of the speeds', () => {
  const { W } = workspace();
  const net = () => plain(W.build(data, apps, {})).drawers.find(d => d.id === 'net');
  assert.match(net().bar, /^↑.* ↓/);
  assert.equal('offline' in net(), false);
  W.reach = { ...start, state: 'no_internet', misses: 2, checked: Date.now() - 12000 };
  const off = net();
  assert.equal(off.bar, 'Offline');
  assert.equal(off.offline, 'no_internet');
  assert.deepEqual(off.head, { text: 'No internet' }, 'the header row holds only the title');
  assert.match(off.note, /^Connected to the router, but the internet isn’t answering\. Checked 1\d s ago\.$/);
  W.reach = { ...W.reach, state: 'no_network', checked: Date.now() };
  assert.equal(net().head.text, 'Not connected');
  assert.equal(net().note, 'This Mac isn’t on any network. Turn on Wi-Fi or plug in a cable. Checked just now.');
});

const window = {};
vm.runInNewContext(read('ui/data/menubar.js'), { window });
const B = window.OfficeKitMenuBar;

test('the face: red and worried with "!" where the arrow was; Mono draws it in the ink', () => {
  const r = B.read({ id: 'net', bar: 'Offline', offline: 'no_internet' });
  assert.deepEqual(plain(r), { text: 'Offline', value: 0, lines: ['Offline'], offline: true });
  assert.equal(B.mood('net', r), 'off');
  assert.equal(B.beside('net', r), 'Offline');
  const own = B.face('net', r, 'load');
  assert.match(own, /fill="#ff453a"/);
  assert.match(own, /class="mf-off"/);
  assert.doesNotMatch(own, /mf-up|mf-dn/);
  // Worried, as in the mock: brows raised in the middle and a wobbly mouth, not the red face at its limit.
  assert.match(own, /l2\.2-1M[\d.]+ [\d.]+l-2\.2-1/);
  assert.match(own, /t1\.3 0t1\.3-\.2/);
  assert.doesNotMatch(own, /l2 2m0-2-2 2/, 'not the crossed eyes of "at its limit"');
  const mono = B.face('net', r, 'mono');
  assert.doesNotMatch(mono, /#ff453a/);
  assert.match(mono, /class="mf-off"/);
  // The same width as the online face, so only the words beside it change.
  assert.match(own, /width="31"/);
  // Online and quiet is still asleep, and an unknown offline value is ignored.
  assert.equal(B.mood('net', B.read({ id: 'net', bar: '↑0K ↓0K' })), 'sleep');
  assert.equal(B.mood('net', B.read({ id: 'net', bar: '↑0K ↓0K', offline: 'yes' })), 'sleep');
});

test('every style of the item says Offline', () => {
  const styles = ['pal', 'text', 'mini', 'graph'];
  for (const style of styles) {
    const saved = B.clean({ order: ['net'], w: { net: { style, color: 'load' } } }, { net: styles });
    const [out] = plain(B.look([{ id: 'net', bar: 'Offline', offline: 'no_network' }], saved));
    assert.equal(out.look.style, style);
    assert.equal(out.look.text, 'Offline', style);
    assert.deepEqual(out.look.lines, ['Offline'], `${style}: one line, not two speeds`);
    assert.match(out.face, /mf-off/, style);
  }
});
