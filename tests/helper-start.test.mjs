import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import vm from 'node:vm';
import { writeAppBundle } from '../scripts/build-app-ui.mjs';

const read = path => readFileSync(new URL(`../${path}`, import.meta.url), 'utf8');
const outcomeSource = read('assets/officekit-outcome.js');
const helperSource = read('assets/officekit-helper.js');
const tick = () => new Promise(resolve => setImmediate(resolve));

function status() {
  const classes = new Set(['ok-action-dock__status']);
  return {
    dataset: {}, textContent: '', hiddenByPage: false, children: [],
    classList: { add: name => classes.add(name), remove: name => classes.delete(name), contains: name => classes.has(name) },
    setAttribute() {}, append() {},
    closest(selector) {
      if (selector === '[hidden],.hidden') return this.hiddenByPage ? {} : null;
      return selector.startsWith('.ok-action-dock,') ? {} : null;
    },
  };
}

function page(id, slot) {
  return {
    id, open: true,
    closest(selector) { return selector === '[hidden],.hidden' ? (this.open ? null : {}) : this; },
    querySelectorAll: () => [slot].flat().filter(Boolean),
  };
}

/** The page with one open tool, a clock the test moves, and an app whose helper state the test sets. */
async function load({ id = 'tab-pdf', state = 'stopped', tauri = true, editor = null, slot = status() } = {}) {
  const open = page(id, slot);
  const listeners = {};
  const timers = new Map();
  const calls = [];
  const popups = [];
  let now = 10_000;
  let nextTimer = 0;
  let emit;
  const context = {
    Date: { now: () => now }, Promise,
    setTimeout: (run, ms) => { timers.set(++nextTimer, { run, at: now + ms }); return nextTimer; },
    clearTimeout: timer => timers.delete(timer),
    document: {
      addEventListener: (type, listener) => { listeners[type] = listener; },
      querySelectorAll: () => [open],
      getElementById: name => (name === 'pdf-editor-workspace' && editor ? { pdfEditor: editor } : null),
    },
  };
  if (tauri) {
    context.__TAURI__ = {
      core: { invoke: async command => { calls.push(command); return command === 'backend_state' ? { state, sinceMs: 1 } : { state: 'starting', sinceMs: 0 }; } },
      event: { listen: async (name, handler) => { assert.equal(name, 'backend-state'); emit = value => handler({ payload: { state: value, sinceMs: 0 } }); } },
    };
  }
  context.window = context;
  vm.createContext(context);
  vm.runInContext(outcomeSource, context);
  context.officekitOutcome.popup = (text, recovery, _doc, options) => popups.push({ text, recovery, keep: options?.keep });
  vm.runInContext(helperSource, context);
  await tick();
  await tick();
  return {
    open, slot, calls, popups, helper: context.officekitHelper, emit: value => emit(value),
    press: () => listeners.click({ target: open }),
    shown: () => listeners['officekit:tab-shown'](),
    pass(ms) {
      now += ms;
      for (const [timer, { run, at }] of [...timers]) if (at <= now) { timers.delete(timer); run(); }
    },
  };
}

const answer = (status, code) => ({ status, clone: () => ({ json: async () => ({ error: { code } }) }) });
/** A request that stays open until the test answers it. */
function request(app) {
  let finish;
  const followed = app.helper.follow()(new Promise(resolve => { finish = resolve; }));
  return { async finish(response = { status: 200 }) { finish(response); return followed; } };
}

test('an action that waits for the helper says Initialising… after 0.3 s and goes quiet when it is ready', async () => {
  const app = await load();
  app.press();
  const sent = request(app);
  app.emit('starting');
  app.pass(299);
  assert.equal(app.slot.textContent, '', 'a start that is quick enough is never mentioned');
  app.pass(1);
  assert.equal(app.slot.textContent, 'Initialising…');
  assert.equal(app.slot.dataset.state, 'working');
  assert.equal('starting' in app.slot.dataset, true, 'the spinner is drawn');
  app.emit('ready');
  assert.equal(app.slot.textContent, '');
  assert.equal('starting' in app.slot.dataset, false);
  assert.equal((await sent.finish()).status, 200);
  assert.deepEqual(app.popups, []);
});

test('the words the tool was showing come back, and newer words are left alone', async () => {
  const app = await load();
  app.slot.textContent = 'Your original is not changed.';
  app.press();
  const first = request(app);
  app.emit('starting');
  app.pass(300);
  app.emit('ready');
  assert.equal(app.slot.textContent, 'Your original is not changed.');
  await first.finish();

  app.press();
  const second = request(app);
  app.emit('starting');
  app.pass(300);
  app.slot.textContent = 'Merging 3 files…';
  app.emit('ready');
  assert.equal(app.slot.textContent, 'Merging 3 files…');
  await second.finish();
});

test('polls, loads on open and answers from the app itself say nothing', async () => {
  const app = await load();
  const poll = request(app);
  app.emit('starting');
  app.pass(400);
  assert.equal(app.slot.textContent, '', 'no press, no message');
  app.press();
  app.pass(1001);
  const late = request(app);
  app.pass(400);
  assert.equal(app.slot.textContent, '', 'too long after the press to belong to it');
  await poll.finish(answer(503, 'backend_unavailable'));
  await late.finish(answer(503, 'backend_unavailable'));
  assert.deepEqual(app.popups, [], 'nor does a background request open a popup');

  const slow = await load({ id: 'tab-network' });
  slow.press();
  const own = request(slow);
  slow.pass(400);
  assert.equal(slow.slot.textContent, '', 'the helper stayed stopped, so nothing is waiting for it');
  await own.finish();
});

test('a wrapper around the status line is never written to', async () => {
  const line = status();
  const wrapper = { ...status(), children: [line] };
  const app = await load({ id: 'tab-pii', slot: [wrapper, line] });
  app.press();
  const sent = request(app);
  app.emit('starting');
  app.pass(300);
  assert.equal(line.textContent, 'Initialising…');
  assert.equal(wrapper.textContent, '');
  await sent.finish();
  assert.equal(line.textContent, '');
});

test('a page that was left, or one without a status line, shows nothing', async () => {
  const app = await load();
  app.press();
  const sent = request(app);
  app.emit('starting');
  app.open.open = false;
  app.pass(300);
  assert.equal(app.slot.textContent, '');
  await sent.finish();

  const bare = await load({ slot: null });
  bare.press();
  const other = request(bare);
  bare.emit('starting');
  bare.pass(300);
  assert.equal((await other.finish()).status, 200);
});

test('a start that fails and a helper that ends open the approved popups once', async () => {
  const app = await load();
  app.press();
  const failed = request(app);
  app.emit('starting');
  app.pass(300);
  const response = await failed.finish(answer(503, 'backend_unavailable'));
  assert.equal(response.status, 503, 'the tool still gets its answer');
  assert.equal(app.slot.textContent, '');
  assert.deepEqual(app.popups, [{ keep: true, text: 'OfficeKit could not start this tool.',
    recovery: 'Nothing was changed and your files are still listed. Close this and press the action again.' }]);

  app.press();
  await request(app).finish(answer(502, 'backend_restarted'));
  assert.equal(app.popups[1].text, 'OfficeKit had to restart this tool.');
  app.press();
  await request(app).finish(answer(503, 'media_busy'));
  assert.equal(app.popups.length, 2, 'other failures stay with the tool');
});

test('an open PDF is reported as closed when the helper ends, but not by an idle stop', async () => {
  let forgotten = 0;
  const editor = { state: { document: { id: 'a' } }, forget() { forgotten += 1; this.state.document = null; } };
  const app = await load({ id: 'tab-pdf-editor', state: 'ready', editor });
  app.press();
  const sent = request(app);
  app.emit('stopped');
  assert.equal(forgotten, 1);
  assert.deepEqual(app.popups, [{ keep: true, text: 'OfficeKit had to restart this tool, and the open PDF was closed.',
    recovery: 'Files you saved are not affected. Changes since the last save are lost. Open the PDF again to continue.' }]);
  await sent.finish(answer(502, 'backend_restarted'));
  assert.equal(forgotten, 1);

  // The app sends only the newest state, so a quick restart can skip "stopped".
  const quick = await load({ id: 'tab-pdf-editor', state: 'ready', editor: { state: { document: { id: 'b' } }, forget() { this.state.document = null; } } });
  quick.emit('starting');
  assert.equal(quick.popups.length, 1);

  const idle = await load({ id: 'tab-pdf-editor', state: 'ready', editor: { state: { document: null }, forget() { assert.fail('nothing was open'); } } });
  idle.emit('stopping');
  idle.emit('stopped');
  assert.deepEqual(idle.popups, []);

  // A PDF nobody used for half an hour no longer holds off the stop, but its page is still there.
  const expired = await load({ id: 'tab-pdf-editor', state: 'ready', editor: { state: { document: { id: 'c' } }, forget() { this.state.document = null; } } });
  expired.emit('stopping');
  expired.emit('ready');
  assert.deepEqual(expired.popups, [], 'a refused stop loses nothing');
  expired.emit('stopping');
  expired.emit('stopped');
  expired.emit('starting');
  assert.equal(expired.popups.length, 1);
});

test('opening a tool starts the helper, and the pages the app answers itself do not', async () => {
  const app = await load();
  app.shown();
  assert.deepEqual(app.calls, ['backend_state', 'backend_prewarm']);
  app.emit('ready');
  app.shown();
  app.press();
  assert.equal(app.calls.length, 2, 'a running helper is not asked again');
  for (const id of ['tab-tools', 'tab-activity', 'tab-settings', 'tab-system', 'tab-clipboard', 'tab-dictate']) {
    const own = await load({ id });
    own.shown();
    own.press();
    assert.deepEqual(own.calls, ['backend_state'], id);
  }
});

test('in a browser without the app nothing waits and nothing is called', async () => {
  const app = await load({ tauri: false });
  app.shown();
  app.press();
  const sent = request(app);
  app.pass(400);
  assert.equal(app.slot.textContent, '');
  await sent.finish();
  assert.deepEqual(app.calls, []);
});

test('the kept popup is not replaced by the tool\'s own message while it is open', () => {
  const nodes = {};
  const dialog = { open: false, dataset: {}, showModal() { this.open = true; }, close() { this.open = false; }, querySelector: id => (nodes[id] ||= { focus() {} }) };
  const doc = { getElementById: () => dialog };
  const context = { document: doc };
  context.window = context;
  vm.createContext(context);
  vm.runInContext(outcomeSource, context);
  context.officekitOutcome.popup('Could not start', 'Try later', doc, { keep: true });
  context.officekitOutcome.popup('Request failed', '', doc);
  assert.equal(nodes['#ok-error-text'].textContent, 'Could not start');
  dialog.close();
  context.officekitOutcome.popup('Request failed', '', doc);
  assert.equal(nodes['#ok-error-text'].textContent, 'Request failed');
  context.officekitOutcome.popup('Another', '', doc);
  assert.equal(nodes['#ok-error-text'].textContent, 'Another');
});

test('every API request of the app goes through the helper, and the bundle ships it', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'officekit-bundle-'));
  try {
    await writeAppBundle({ root: new URL('..', import.meta.url).pathname, outDir: dir });
    const app = readFileSync(join(dir, 'officekit-app.js'), 'utf8');
    assert.match(app, /const followed = window\.OfficeKitHelper\.follow\(\)/);
    // The one place that reaches the network, and it is followed.
    assert.match(app, /return followed\(originalFetch\(targetInput/);
    assert.equal(app.match(/originalFetch\(targetInput/g).length, 1);
    assert.match(app, /window\.OfficeKitHelper = Object\.freeze/);
    assert.match(app, /Object\.assign\(H\.page,\{/);
    // A time limit on an answer never counts the engine's own start.
    assert.doesNotMatch(app, /setTimeout\(\(\)=>ctl\.abort\(\),15000\)/);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

/** The new window's helper (ui/data/helper.js) with a clock the test moves. */
function newHelper({ state = 'stopped', key = 'batch_rename' } = {}) {
  const calls = [], said = [], listeners = {}, timers = new Map();
  let now = 10_000, id = 0, emit;
  const context = { Date: { now: () => now }, Promise, Object, Set, Infinity,
    setTimeout: (run, ms) => { timers.set(++id, { run, at: now + ms }); return id; }, clearTimeout: t => timers.delete(t),
    document: { addEventListener: (type, run) => { listeners[type] = run; } },
    __TAURI__: { core: { invoke: async command => { calls.push(command); return command === 'backend_state' ? { state } : null; } }, event: { listen: async (_, run) => { emit = s => run({ payload: { state: s } }); } } } };
  context.window = context;
  vm.runInNewContext(read('ui/data/helper.js'), context);
  const H = context.OfficeKitHelper;
  Object.assign(H.page, { key: () => key, show: () => said.push('show'), clear: () => said.push('clear'), notStarted: () => said.push('not started'), restarted: () => said.push('restarted'), stopped: () => said.push('stopped') });
  const pass = ms => { const end = now + ms; for (;;) { const due = [...timers].filter(([, t]) => t.at <= end).sort((a, b) => a[1].at - b[1].at)[0]; if (!due) break; timers.delete(due[0]); now = due[1].at; due[1].run(); } now = end; };
  return { H, calls, said, pass, press: () => listeners.click({}), emit: s => emit(s), timers, leave: () => { key = null; } };
}
const says = (status, code) => ({ status, clone: () => ({ json: async () => ({ error: { code } }) }) });

test('new window: a press starts the engine, says so after 0.3 s, and the answer clears it', async () => {
  const t = newHelper(); await tick(); await tick();
  t.press(); assert.ok(t.calls.includes('backend_prewarm'));
  t.emit('starting');
  let finish; const done = t.H.follow()(new Promise(r => { finish = r; }));
  t.pass(299); assert.ok(!t.said.includes('show'));
  t.pass(1); assert.ok(t.said.includes('show'));
  t.emit('ready'); assert.equal(t.said.at(-1), 'clear');
  finish(says(200)); await done; assert.equal(t.timers.size, 0);
});

test('new window: a request nobody pressed for, and a tool the app answers itself, say nothing', async () => {
  const t = newHelper(); await tick(); await tick();
  t.emit('starting'); void t.H.follow()(new Promise(() => {})); t.pass(2000);
  await t.H.follow()(Promise.resolve(says(503, 'backend_unavailable')));
  t.leave(); t.press(); void t.H.follow()(new Promise(() => {})); t.pass(2000);
  assert.ok(!t.said.includes('show') && !t.said.includes('not started'));
  assert.ok(!t.calls.includes('backend_prewarm'));
});

test('new window: a failed start and a restart are said, and other refusals are left to the tool', async () => {
  const t = newHelper(); await tick(); await tick();
  t.press();
  for (const [status, code] of [[503, 'backend_unavailable'], [502, 'backend_restarted'], [503, 'queue_full'], [404, 'backend_restarted']]) await t.H.follow()(Promise.resolve(says(status, code)));
  assert.deepEqual(t.said.filter(x => /started/.test(x)), ['not started', 'restarted']);
  t.emit('ready'); t.emit('starting'); assert.ok(t.said.includes('stopped'));
});

test('new window: a time limit does not count the start of the engine', async () => {
  const t = newHelper(); await tick(); await tick();
  let late = 0; t.H.limit(15_000, () => { late++; });
  t.emit('starting'); t.pass(40_000); assert.equal(late, 0);
  t.emit('ready'); t.pass(14_000); assert.equal(late, 0);
  t.pass(20_000); assert.equal(late, 1);
});
