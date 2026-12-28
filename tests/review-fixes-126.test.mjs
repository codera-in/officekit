// Regression tests for the Home weather reading after the CodeRabbit review of PR #126 (ui/look/look.js).
// The page script is a browser file, so the functions are cut out of its source and run against stubs,
// the same way tests/app-bluetooth-status.test.mjs runs its browser code.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';

const look = fs.readFileSync(new URL('../ui/look/look.js', import.meta.url), 'utf8');
const from = look.indexOf('function homeWeatherOn');
const to = look.indexOf('function renderStart');
const slice = look.slice(from, to);
const flush = () => new Promise(resolve => setImmediate(resolve));

function page() {
  const invoked = [];
  const pending = [];
  const sandbox = {
    st: { view: 'files' },
    renders: 0,
    localStorage: { getItem: () => 'on' },
    setTimeout: () => 0,
    renderStart() { sandbox.renders += 1; },
    show(view) { sandbox.st.view = view; },
    window: { __TAURI__: { core: { invoke: cmd => { invoked.push(cmd); return new Promise(resolve => pending.push(resolve)); } } } },
  };
  vm.createContext(sandbox);
  vm.runInContext(`${slice}\n;globalThis.homeWeatherFetch = homeWeatherFetch;`, sandbox);
  return { sandbox, invoked, pending };
}

test('a reading asked for before leaving Home is dropped when it arrives after a return to Home', async () => {
  const { sandbox, invoked, pending } = page();
  sandbox.homeWeatherFetch();
  await flush();
  assert.equal(invoked.length, 1, 'the first visit asks for the reading');
  sandbox.show('files');
  sandbox.show('start');
  pending[0]({ state: 'ok', temperature: 14 });
  await flush();
  assert.equal(sandbox.st.homeWx, null, 'the reply for the earlier visit is not kept');
});

test('after a return to Home a fresh reading is asked for and kept', async () => {
  const { sandbox, invoked, pending } = page();
  sandbox.homeWeatherFetch();
  await flush();
  sandbox.show('files');
  sandbox.show('start');
  sandbox.homeWeatherFetch();
  await flush();
  assert.equal(invoked.length, 2, 'the return asks again, without waiting out the old minute');
  pending[1]({ state: 'ok', temperature: 9 });
  await flush();
  assert.deepEqual(sandbox.st.homeWx, { state: 'ok', temperature: 9 });
});

test('a reading that arrives on the same visit is kept', async () => {
  const { sandbox, pending } = page();
  sandbox.homeWeatherFetch();
  await flush();
  pending[0]({ state: 'ok', temperature: 11 });
  await flush();
  assert.deepEqual(sandbox.st.homeWx, { state: 'ok', temperature: 11 });
});
