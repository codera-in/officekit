import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';
import vm from 'node:vm';

// When the internet does not answer, the Network menu bar item turns red and worried and says "Offline" (approved
// mock network-offline-face, owner 2027-01-02). The shell's check is src-tauri/src/network_reach.rs.
const read = f => fs.readFileSync(new URL(`../${f}`, import.meta.url), 'utf8');
const plain = v => JSON.parse(JSON.stringify(v));

function workspace(answers = []) {
  const calls = [];
  const ctx = {
    window: {}, published: 0, calls,
    tauriInvoke: () => async (name, args) => {
      calls.push(name);
      if (name === 'network_reach') { const a = answers.shift(); if (a instanceof Error) throw a; return a; }
      return undefined;
    },
  };
  const W = vm.runInNewContext(`${read('assets/officekit-workspace.js')};
    officekitPublishMenuDrawers = async () => { published += 1; };
    ({ next: officekitNextNetworkReach, due: officekitNetworkReachDue, refresh: officekitRefreshNetworkReach,
       words: officekitNetworkReachWords, build: officekitBuildDrawers,
       get reach() { return officekitNetworkReach; }, set reach(v) { officekitNetworkReach = v; },
       set network(on) { officekitMenuStats = { ...officekitMenuStats, network: on }; } })`, ctx);
  return { W, ctx };
}

const start = { state: 'online', misses: 0, at: 0, busy: false };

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
  assert.deepEqual(plain(r), { state: 'online', misses: 0, at: 4, busy: false });
  // An answer the shell could not give changes nothing but the time.
  for (const bad of [null, undefined, 'offline', 7]) assert.deepEqual(plain(W.next({ ...start, misses: 1 }, bad, 9)), { ...start, misses: 1, at: 9 });
});

test('it asks every 30 s, every 10 s after a miss, and never twice at once', () => {
  const { W } = workspace();
  assert.equal(W.due({ ...start, at: 0 }, 29999), false);
  assert.equal(W.due({ ...start, at: 0 }, 30000), true);
  assert.equal(W.due({ ...start, misses: 1, at: 0 }, 10000), true);
  assert.equal(W.due({ ...start, misses: 1, at: 0 }, 9999), false);
  assert.equal(W.due({ ...start, busy: true, at: 0 }, 99999), false);
});

test('it asks only while the Network item is on, and redraws only when the state changes', async () => {
  const { W, ctx } = workspace(['no_internet', 'no_internet', 'online', new Error('no shell')]);
  W.network = false;
  await W.refresh(1e9);
  assert.deepEqual(ctx.calls, [], 'nothing is sent while the Network item is off');
  W.network = true;
  await W.refresh(1e9);
  assert.equal(W.reach.state, 'online'); assert.equal(ctx.published, 0, 'one miss: no redraw');
  W.reach = { ...W.reach, at: 0 }; await W.refresh(1e9);
  assert.equal(W.reach.state, 'no_internet'); assert.equal(ctx.published, 1);
  W.reach = { ...W.reach, at: 0 }; await W.refresh(1e9);
  assert.equal(W.reach.state, 'online'); assert.equal(ctx.published, 2);
  W.reach = { ...W.reach, at: 0 }; await W.refresh(1e9);
  assert.equal(W.reach.state, 'online', 'a failed call changes nothing'); assert.equal(W.reach.busy, false);
  assert.deepEqual(ctx.calls, ['network_reach', 'network_reach', 'network_reach', 'network_reach']);
});

test('offline, the Network drawer says Offline and the panel says which, instead of the speeds', () => {
  const { W } = workspace();
  const data = { cpu_percent: 5, memory_percent: 40, storage_percent: 30, upload_bytes_per_second: 0, download_bytes_per_second: 0, captured_at: '2027-01-02T10:00:00Z' };
  const apps = { cpu: [], memory: [], gpu: [] };
  const net = () => plain(W.build(data, apps, {})).drawers.find(d => d.id === 'net');
  assert.match(net().bar, /^↑.* ↓/);
  assert.equal('offline' in net(), false);
  W.reach = { state: 'no_internet', misses: 2, at: Date.now() - 10000, busy: false };
  const off = net();
  assert.equal(off.bar, 'Offline');
  assert.equal(off.offline, 'no_internet');
  assert.equal(off.head.text, 'No internet');
  assert.match(off.head.aside, /^Checked 1\d s ago$/);
  assert.equal(off.note, 'Connected to the router, but the internet isn’t answering.');
  W.reach = { ...W.reach, state: 'no_network' };
  assert.equal(net().head.text, 'Not connected');
  assert.equal(net().note, 'This Mac isn’t on any network. Turn on Wi-Fi or plug in a cable.');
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
  const saved = B.clean({ order: ['net'], w: { net: { style: 'pal', color: 'load' } } }, { net: ['pal', 'text', 'mini', 'graph'] });
  const [pal] = plain(B.look([{ id: 'net', bar: 'Offline', offline: 'no_network' }], saved));
  assert.equal(pal.look.text, 'Offline');
  assert.match(pal.look.face, /mf-off/);
  const text = B.clean({ order: ['net'], w: { net: { style: 'text' } } }, { net: ['pal', 'text', 'mini', 'graph'] });
  assert.equal(plain(B.look([{ id: 'net', bar: 'Offline', offline: 'no_network' }], text))[0].look.text, 'Offline');
});
