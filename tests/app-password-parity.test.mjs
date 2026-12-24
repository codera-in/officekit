import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';
import vm from 'node:vm';

// What the parked 1.0.190 password tests asserted about the screen, run against the new one: the Password &
// Passphrase Generator page (ui/wire/privacy.js) and the launcher's password settings (ui/wire/settings.js), as
// written, on stand-ins for the page. The client itself is tested in tests/password-generator-ui.test.mjs.
// Ledger: docs/parity/test-migration/node-calculators-developer.md.
const read = f => fs.readFileSync(new URL(`../ui/wire/${f}`, import.meta.url), 'utf8');
const privacy = read('privacy.js');
const between = (source, from, to) => { const a = source.indexOf(from), b = source.indexOf(to, a); assert.ok(a > 0 && b > a, `${from} … ${to} is in the wiring`); return source.slice(a, b); };
const page = between(privacy, 'const PW=', '/* ══ Hide personal details');
const leaving = between(privacy, '/* ── open and leaving', '\n}\n');
const tick = () => new Promise(resolve => setImmediate(resolve));
// Values made inside the vm belong to another realm; they are kept as plain copies.
const plain = x => JSON.parse(JSON.stringify(x));
const esc = s => String(s ?? '').replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

// The generator page, open. `answers` are what the client gives back, in order; a function is called with its options.
function openGenerator({ answers = [], copy = async () => {} } = {}) {
  const seen = { html: [], bars: [], requests: [], copied: [], timers: [], stored: [], toasts: [] };
  const next = options => { const a = answers.shift(); return typeof a === 'function' ? a(options) : a instanceof Error ? Promise.reject(a) : Promise.resolve(a); };
  const view = { contains: () => false };
  const spec = { custom: 'password' }, tool = { id: 'password_generator', n: 'Password generator' };
  const recording = name => new Proxy({}, { get: (_t, key) => (...args) => { seen.stored.push([name, String(key), ...args]); return null; } });
  const context = {
    PV: { passwords: { generatePassword: o => { seen.requests.push({ password: plain(o) }); return next(o); }, generatePassphrase: o => { seen.requests.push({ passphrase: plain(o) }); return next(o); } },
      bits: (length, symbols) => length * (symbols ? 6.5 : 6) },
    st: { view: 'tool', spec }, SPECS: { password_generator: spec, other: { custom: 'other' } }, BESPOKE: {},
    document: { activeElement: null }, $: () => null, esc, ico: () => '', lockLine: () => '', hydrate: () => {},
    plStrength: bits => (Number.isFinite(bits) ? 'Strong' : '—'), canRun: () => true, paidOr: (_t, _label, fn) => fn,
    setHtml: (_v, html) => seen.html.push(html), ownBar: (status, buttons, tone) => seen.bars.push({ status, tone: tone || '', buttons: Array.from(buttons, b => ({ label: b.l, off: !!b.dis, press: b.fn })) }),
    resultCopy: async text => { seen.copied.push(text); return copy(text); },
    setTimeout: fn => { seen.timers.push(fn); return seen.timers.length; }, clearTimeout: id => { if (id) seen.timers[id - 1] = null; },
    toast: text => seen.toasts.push(text), localStorage: recording('localStorage'), sessionStorage: recording('sessionStorage'), REC: recording('records'),
    Number, Math, String, Promise, NaN,
  };
  vm.runInNewContext(`const here=s=>st.view==='tool'&&st.spec===s; let openTool=function(){ return 'opened'; }, show=function(){ return 'shown'; };
${page}
${leaving}
this.api={PW,open:id=>openTool(id),show:v=>show(v)};`, context);
  context.BESPOKE.password(spec, view, tool);
  const target = hit => ({ closest: selector => hit[selector] || null, dataset: {} });
  return {
    seen, state: context.api.PW, api: context.api,
    bar: () => seen.bars.at(-1), html: () => seen.html.at(-1),
    button: label => seen.bars.at(-1).buttons.find(b => b.label === label),
    click: hit => view.onclick({ target: target(hit) }),
    change: (field, value, type = 'change') => view.onchange({ type, target: { dataset: { pf: field }, value } }),
    // A changed setting asks again after a short wait; this is that wait ending.
    runTimers: () => { const due = seen.timers.filter(Boolean); seen.timers.length = 0; due.forEach(fn => fn()); },
  };
}
const password = (value, bits = 127.4) => ({ value, bits });

test('opening the generator makes a password with the default settings and offers Copy and New, nothing else', async () => {
  const g = openGenerator({ answers: [password('Xk<3"&q9-first-secret')] });
  await tick();
  assert.deepEqual(g.seen.requests, [{ password: { length: 20, includeSymbols: true } }]);
  assert.ok(g.html().includes(esc('Xk<3"&q9-first-secret'))); // drawn as text, never as markup
  assert.ok(!g.html().includes('Xk<3"&q9'));
  assert.deepEqual(g.bar().buttons.map(b => [b.label, b.off]), [['Copy password', false], ['New password', false]]);
  assert.equal(g.bar().status, 'Generated on this device. It has not been saved.');
  assert.match(g.html(), /Generated secrets are never saved to recents, favorites, bookmarks or telemetry\./);
  assert.match(g.html(), /Leaving this screen clears them\./);
});

test('a changed setting dims the old password and switches Copy off until the new one is there', async () => {
  const g = openGenerator({ answers: [password('first-secret-aaaaaaaa'), password('second-secret-bbbbbbb', 119.1)] });
  await tick();
  g.click({ '[data-sym]': {} });
  assert.equal(g.state.symbols, false);
  assert.equal(g.button('Copy password').off, true);
  assert.match(g.html(), /class="pw old"/);
  g.runTimers();
  await tick();
  assert.deepEqual(g.seen.requests.at(-1), { password: { length: 20, includeSymbols: false } });
  assert.ok(g.html().includes('second-secret-bbbbbbb'));
  assert.ok(!g.html().includes('first-secret-aaaaaaaa'));
  assert.equal(g.button('Copy password').off, false);
  assert.doesNotMatch(g.html(), /class="pw old"/);
});

test('an answer for settings that have since changed is dropped, never shown', async () => {
  let release;
  const slow = new Promise(resolve => { release = resolve; });
  const g = openGenerator({ answers: [() => slow, password('for-the-new-settings')] });
  g.change('length', '32');
  g.runTimers();
  await tick();
  release(password('for-the-old-settings'));
  await tick();
  assert.deepEqual(g.seen.requests.map(r => r.password.length), [20, 32]);
  assert.equal(g.state.out, 'for-the-new-settings');
  assert.ok(!g.seen.html.some(html => html.includes('for-the-old-settings')));
});

test('switching to Passphrase forgets the password first and asks with the chosen words and separator', async () => {
  const g = openGenerator({ answers: [password('a-password-to-forget!'), password('amber.river.cloud.gentle.stone.moon', 77.5)] });
  await tick();
  g.click({ '[data-pt]': { dataset: { pt: 'Passphrase' } } });
  assert.equal(g.state.out, '');
  assert.ok(!g.html().includes('a-password-to-forget!'));
  assert.deepEqual(g.bar().buttons.map(b => b.label), ['New passphrase']);
  g.runTimers();
  await tick();
  assert.deepEqual(g.seen.requests.at(-1), { passphrase: { wordCount: 6, separator: ' ' } });
  assert.deepEqual(g.bar().buttons.map(b => b.label), ['Copy passphrase', 'New passphrase']);
  g.change('separator', '.');
  g.runTimers();
  assert.deepEqual(g.seen.requests.at(-1), { passphrase: { wordCount: 6, separator: '.' } });
});

test('Copy copies only when pressed, and a refused clipboard is explained without showing the secret anywhere else', async () => {
  const secret = 'Sensitive-password-42!';
  const g = openGenerator({ answers: [password(secret)], copy: async () => { throw new Error('denied'); } });
  await tick();
  assert.deepEqual(g.seen.copied, []);
  await g.button('Copy password').press();
  assert.deepEqual(g.seen.copied, [secret]);
  assert.equal(g.bar().status, 'Could not access the clipboard. Check clipboard permission and try again.');
  assert.equal(g.bar().tone, 'bad');
  assert.ok(!g.seen.bars.some(b => b.status.includes(secret)));
  const ok = openGenerator({ answers: [password(secret)] });
  await tick();
  await ok.button('Copy password').press();
  assert.equal(ok.bar().status, 'Copied to clipboard. OfficeKit did not save it.');
  assert.equal(ok.bar().tone, 'ok');
  for (const run of [g, ok]) {
    assert.deepEqual(run.seen.stored, []); // nothing kept in storage or the record store
    assert.deepEqual(run.seen.toasts, []); // and nothing toasted
  }
});

test('a generation that fails says why and leaves nothing to copy', async () => {
  const g = openGenerator({ answers: [new Error('Password API returned an invalid response.')] });
  await tick();
  assert.equal(g.bar().status, 'Password API returned an invalid response.');
  assert.equal(g.bar().tone, 'bad');
  assert.deepEqual(g.bar().buttons.map(b => b.label), ['New password']);
  assert.equal(g.state.out, '');
});

test('leaving the generator, for another tool or another page, forgets the secret', async () => {
  const toOther = openGenerator({ answers: [password('secret-one-aaaaaaaaaa')] });
  await tick();
  assert.equal(toOther.state.out, 'secret-one-aaaaaaaaaa');
  assert.equal(toOther.api.open('other'), 'opened');
  assert.equal(toOther.state.out, '');
  assert.ok(Number.isNaN(toOther.state.bits));
  const toHome = openGenerator({ answers: [password('secret-two-bbbbbbbbbb')] });
  await tick();
  assert.equal(toHome.api.show('home'), 'shown');
  assert.equal(toHome.state.out, '');
  // Coming back to the tool view itself keeps what is on it.
  const stay = openGenerator({ answers: [password('secret-three-ccccccc')] });
  await tick();
  stay.api.show('tool');
  assert.equal(stay.state.out, 'secret-three-ccccccc');
});

// The two launcher password settings, as ui/wire/settings.js handles a change to them.
async function changeSetting(key, input) {
  const lines = between(read('settings.js'), "if(key==='desk.quickPasswordLength')", "if(key==='desk.windowGap')");
  const out = { saved: [], said: [] };
  const context = { saveDesk: (_sec, patch) => out.saved.push(plain(patch)), say: (_sec, text, bad) => out.said.push([text, bad === true]), Number, Set };
  vm.runInNewContext(`this.change=async function(key,x){ const sec='launcher'; ${lines} };`, context);
  await context.change(key, input);
  return out;
}

test('the launcher\'s password length is saved only from 8 to 128, and its symbols only as unique ASCII punctuation', async () => {
  const length = n => changeSetting('desk.quickPasswordLength', { valueAsNumber: n });
  assert.deepEqual((await length(24)).saved, [{ quickPasswordLength: 24 }]);
  assert.deepEqual((await length(8)).saved, [{ quickPasswordLength: 8 }]);
  assert.deepEqual((await length(128)).saved, [{ quickPasswordLength: 128 }]);
  for (const bad of [7, 129, 20.5, NaN]) assert.deepEqual((await length(bad)).saved, [], String(bad));
  const symbols = value => changeSetting('desk.quickPasswordSymbols', { value });
  assert.deepEqual((await symbols('!@#$')).saved, [{ quickPasswordSymbols: '!@#$' }]);
  assert.deepEqual((await symbols('')).saved, [{ quickPasswordSymbols: '' }]);
  for (const bad of ['!!', 'abc', '!é', '!@#$%^&*()-_=+[]{};:,.<>/?|~`\'"\\!']) {
    const out = await symbols(bad);
    assert.deepEqual(out.saved, [], bad);
    assert.deepEqual(out.said, [['Use up to 32 unique ASCII punctuation characters.', true]], bad);
  }
  const drawn = read('settings.js');
  assert.match(drawn, /l==='Default length'\) return R\.num\(r,d\?d\.quickPasswordLength\?\?20:20,'desk\.quickPasswordLength'\)/);
  assert.match(drawn, /l==='Allowed special characters'\) return R\.text\(r,d\?d\.quickPasswordSymbols\?\?'!@#\$%&\*\?-_\+=':'!@#\$%&\*\?-_\+=','desk\.quickPasswordSymbols'\)/);
});
