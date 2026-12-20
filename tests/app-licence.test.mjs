import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';
import vm from 'node:vm';

// The redesigned window follows the native licence state as the old page did (plan 2026-12-19-redesign-port-prototype,
// Task A5): 'checking' while the first read runs, the shell's event, a re-read every 60 s while visible and on focus.
const code = fs.readFileSync(new URL('../ui/data/licence.js', import.meta.url), 'utf8');

function harness(answers) {
  const timers = [], focus = [], applied = [], listeners = {};
  const doc = { visibilityState: 'visible' };
  const win = { setInterval: (fn, ms) => timers.push({ fn, ms }), addEventListener: (name, fn) => name === 'focus' && focus.push(fn) };
  const context = { window: win, document: doc, Promise };
  vm.runInNewContext(code, context);
  const reads = { n: 0 };
  const invoke = async command => {
    assert.equal(command, 'license_state');
    reads.n++;
    const next = answers.shift();
    if (next instanceof Error) throw next;
    return next;
  };
  const listen = async (name, fn) => { listeners[name] = fn; };
  const tick = () => new Promise(resolve => setImmediate(resolve));
  return { win, doc, timers, focus, applied, listeners, reads, invoke, listen, tick, follow: opts => win.OfficeKitLicence.follow({ apply: v => applied.push(v), ...opts }) };
}

test('without a native shell there is no gate: the state is none and nothing is read', async () => {
  const h = harness([]);
  h.follow({});
  await h.tick();
  assert.deepEqual(h.applied, ['none']);
  assert.equal(h.timers.length, 0);
});

test('checking while the first read runs, then the state the shell reports', async () => {
  const h = harness(['locked']);
  h.follow({ invoke: h.invoke, listen: h.listen });
  assert.deepEqual(h.applied, ['checking']);
  await h.tick();
  assert.deepEqual(h.applied, ['checking', 'locked']);
});

test('an unreadable first read means no gate; an unreadable later read keeps what was known', async () => {
  const h = harness([new Error('no such command'), 'active', 'bogus', new Error('down')]);
  h.follow({ invoke: h.invoke, listen: h.listen });
  await h.tick();
  assert.deepEqual(h.applied, ['checking', 'none']);
  h.focus[0](); await h.tick();
  h.focus[0](); await h.tick();
  h.focus[0](); await h.tick();
  assert.deepEqual(h.applied, ['checking', 'none', 'active']);
});

test('the poll re-reads every 60 s only while the window is visible, and a focus re-reads', async () => {
  const h = harness(['active', 'expired', 'locked']);
  h.follow({ invoke: h.invoke, listen: h.listen });
  await h.tick();
  assert.equal(h.timers[0].ms, 60_000);
  h.doc.visibilityState = 'hidden';
  h.timers[0].fn(); await h.tick();
  assert.equal(h.reads.n, 1);
  h.doc.visibilityState = 'visible';
  h.timers[0].fn(); await h.tick();
  h.focus[0](); await h.tick();
  assert.deepEqual(h.applied, ['checking', 'active', 'expired', 'locked']);
});

test('license-state-changed applies a known state directly and re-reads on anything else', async () => {
  const h = harness(['active', 'removed']);
  h.follow({ invoke: h.invoke, listen: h.listen });
  await h.tick();
  h.listeners['license-state-changed']({ payload: 'revoked' });
  assert.deepEqual(h.applied, ['checking', 'active', 'revoked']);
  h.listeners['license-state-changed']({ payload: 42 });
  await h.tick();
  assert.deepEqual(h.applied, ['checking', 'active', 'revoked', 'removed']);
});

test('a shell without the event still polls', async () => {
  const h = harness(['active']);
  h.follow({ invoke: h.invoke, listen: async () => { throw new Error('unknown event'); } });
  await h.tick();
  assert.deepEqual(h.applied, ['checking', 'active']);
  assert.equal(h.timers.length, 1);
});

test('a read that finds the licence still active calls stayed, and read() can be asked for again', async () => {
  const h = harness(['active', 'active', 'locked']);
  let kept = 0;
  const f = h.follow({ invoke: h.invoke, listen: h.listen, stayed: () => kept++ });
  await h.tick();
  assert.equal(kept, 0);
  assert.equal(await f.read(), 'active');
  assert.equal(kept, 1);
  assert.equal(await f.read(), 'locked');
  assert.equal(kept, 1);
  assert.equal(await h.win.OfficeKitLicence.follow({ apply() {} }).read(), 'none');
});
