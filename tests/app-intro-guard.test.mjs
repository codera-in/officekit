import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';
import vm from 'node:vm';

// The first-open intro makes the main window inert until its page says it is done (ui/wire/intro.js). A page that never
// loads, throws or stalls must not keep the window: the window's side has its own limits, the same as the shell's for
// the film's own window (src-tauri/src/intro_film.rs), and hands the window back exactly as done() does, once.
const read = f => fs.readFileSync(new URL(`../${f}`, import.meta.url), 'utf8');
const rust = read('src-tauri/src/intro_film.rs');
const secs = name => +new RegExp(`const ${name}: Duration = Duration::from_secs\\((\\d+)\\)`).exec(rust)[1];

// The window's side of the intro on a stand-in page with a clock the test moves. `shell` is the Tauri invoke, if any.
function start({ shell } = {}) {
  const timers = []; let now = 0, seq = 0;
  const count = { released: 0, srcCleared: 0, home: 0 };
  const listeners = {};
  const frame = {
    hidden: true, src: '', contentWindow: { focus() {}, addEventListener(type, fn) { (listeners[`page:${type}`] ||= []).push(fn); } },
    classList: { set: new Set(), add(c) { this.set.add(c); }, remove(c) { this.set.delete(c); }, contains(c) { return this.set.has(c); } },
    addEventListener(type, fn) { (listeners[type] ||= []).push(fn); }, removeAttribute(name) { if (name === 'src') { count.srcCleared++; frame.src = ''; } },
  };
  let inert = false;
  const win = { get inert() { return inert; }, set inert(v) { if (inert && !v) count.released++; inert = v; } };
  const page = {
    OfficeKitData: { source: 'real' }, URLSearchParams, Promise, Object,
    localStorage: { getItem: () => null, setItem() {} }, navigator: { webdriver: false }, location: { search: '' },
    document: { documentElement: { dataset: { theme: 'light' } } },
    $: sel => (sel === '#intro' ? frame : win), unlocked: () => false, closeAll() {}, winAway() {}, goRoute() { count.home++; }, hist: [], backBtn() {},
    setTimeout: (fn, ms = 0) => { timers.push({ id: ++seq, at: now + ms, fn }); return seq; },
    clearTimeout: id => { const i = timers.findIndex(t => t.id === id); if (i >= 0) timers.splice(i, 1); },
  };
  page.window = page;
  if (shell) page.__TAURI__ = { core: { invoke: shell } };
  vm.createContext(page);
  vm.runInContext(`${read('ui/data/intro.js')}\n${read('ui/wire/intro.js')}\nwindow.done=OfficeKitIntroDone;`, page);
  let finished = false; page.done.then(() => { finished = true; });
  // Moves the clock: timers run in order, each at its own time, and promises settle between them.
  const pass = async ms => {
    const until = now + ms;
    for (;;) {
      await new Promise(setImmediate);
      const next = timers.filter(t => t.at <= until).sort((a, b) => a.at - b.at || a.id - b.id)[0];
      if (!next) break;
      timers.splice(timers.indexOf(next), 1); now = next.at; next.fn();
    }
    now = until; await new Promise(setImmediate);
  };
  const fire = type => (listeners[type] || []).slice().forEach(fn => fn({ error: new Error('the intro page broke') }));
  return { page, frame, win, count, pass, fire, D: page.OfficeKitIntroData, host: () => page.OfficeKitIntroHost, finished: () => finished, pending: () => timers.length };
}
const held = t => { assert.equal(t.win.inert, true, 'the window waits for the intro'); assert.equal(t.frame.hidden, false); assert.ok(t.host()); assert.equal(t.finished(), false); };
const free = t => { assert.equal(t.win.inert, false, 'the window can be used'); assert.equal(t.frame.hidden, true); assert.equal(t.host(), undefined); assert.equal(t.finished(), true); assert.equal(t.count.released, 1, 'handed back once'); };

test('the window’s limits are the shell’s: 6 s to be ready, 20 s of film', () => {
  const { D } = start();
  assert.equal(D.READY_WITHIN_MS, secs('READY_WITHIN') * 1000);
  assert.equal(D.FILM_WITHIN_MS, secs('FILM_WITHIN') * 1000);
  assert.equal(D.SHELL_WITHIN_MS, D.READY_WITHIN_MS + D.FILM_WITHIN_MS + D.SHELL_SLACK_MS);
  assert.ok(D.SHELL_SLACK_MS > 0 && D.SHELL_SLACK_MS <= 5000);
});

test('a page that never reports ready gives the window back when its limit is up', async () => {
  const t = start();
  assert.match(t.frame.src, /^assets\/officekit-intro\.html$/); held(t);
  await t.pass(t.D.READY_WITHIN_MS - 1); held(t);
  await t.pass(1); free(t);
  await t.pass(60_000); free(t);
  assert.equal(t.count.srcCleared, 1); assert.equal(t.pending(), 0);
});

test('a film that starts and never comes to rest gives the window back when its limit is up', async () => {
  const t = start();
  await t.pass(2000); t.host().ready();
  await t.pass(t.D.READY_WITHIN_MS); held(t); // ready in time: the ready limit is over
  await t.pass(t.D.FILM_WITHIN_MS - t.D.READY_WITHIN_MS - 1); held(t);
  await t.pass(1); free(t);
});

test('a frame that fails to load, or a page that throws, gives the window back at once', async () => {
  const a = start(); a.fire('error'); await a.pass(0); free(a);
  await a.pass(60_000); free(a);
  const b = start(); b.fire('load'); b.host().ready(); b.host().shown(); await b.pass(5000); held(b);
  b.fire('page:error'); await b.pass(0); free(b);
});

test('an intro that plays to its end still ends the usual way, once, however long it is looked at', async () => {
  const t = start();
  await t.pass(300); t.host().ready(); await t.pass(900); t.host().shown();
  await t.pass(3 * 60 * 60 * 1000); held(t); // the welcome page and the card wait for the person, with no limit
  const host = t.host(); host.done(); await t.pass(0); free(t);
  host.done(); t.fire('error'); t.fire('page:error'); await t.pass(60_000); free(t);
  assert.equal(t.count.srcCleared, 1); assert.equal(t.pending(), 0);
});

test('the shell’s film: no answer, a refusal and an answer each lead to a window that can be used', async () => {
  // Never answers: the shell's own limits should have, so the window stops waiting just after them.
  const never = start({ shell: () => new Promise(() => {}) });
  await never.pass(0); assert.ok(never.frame.classList.contains('blackout')); held(never);
  await never.pass(never.D.SHELL_WITHIN_MS - 1); held(never);
  await never.pass(1); free(never);
  // Refused: the film plays in the window, under the page's limits.
  const refused = start({ shell: () => Promise.reject(new Error('no film')) });
  await refused.pass(0); assert.equal(refused.frame.src, 'assets/officekit-intro.html'); held(refused);
  await refused.pass(refused.D.READY_WITHIN_MS); free(refused);
  // Answered: the welcome page is next; it is ready, shown, and ends when the person is done.
  let answer; const played = start({ shell: () => new Promise(r => { answer = r; }) });
  await played.pass(12_000); answer(); await played.pass(0);
  assert.equal(played.frame.src, 'assets/officekit-intro.html#welcome'); held(played);
  played.host().ready(); played.host().shown(); await played.pass(played.D.SHELL_WITHIN_MS * 4); held(played);
  played.host().done(); await played.pass(0); free(played);
});

test('the intro page says when it is ready and when its page is at rest', () => {
  const film = read('ui/intro/intro.js');
  // Ready is said once everything above the film has run, just before it plays; shown is welcome()'s last word.
  assert.match(film, /\nif\(host\.ready\) host\.ready\(\);\n(?:.*\n){0,4}play\(\);\n\}\);\s*$/);
  assert.match(film, /\nfunction welcome\(atRest\)\{[^\n]*if\(host\.shown\) host\.shown\(\); \}\n/);
  const built = read('dist-ui/assets/officekit-intro.js');
  assert.ok(built.endsWith(film), 'npm run build:ui has been run');
});
