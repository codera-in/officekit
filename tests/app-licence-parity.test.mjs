import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import vm from 'node:vm';
import { buildBundle, startParityPage } from './helpers/parity-page.mjs';

// The licence in the redesigned window, as the 1.0.190 page's tests held it (legacy locked-app-ui, license-activation-ui,
// licensing-screen-claims, private-beta-ui). The whole bundle is started on a stand-in page with a native shell and an
// API the test answers, so what is checked is what the wired app decides and says, not the text of its source.
// The redesign changed the model on purpose: a Mac without a licence may open any tool and look; an action asks to
// activate (ui/proto/core.js gate, polish.js roHit). The sidecar and the native commands still refuse on their own.
const root = new URL('..', import.meta.url).pathname;
const js = await buildBundle();

const CATALOGUE = { tools: [
  { id: 'loan_emi', name: 'Loan EMI', category: 'Calculators', desc: 'Monthly payment' },
  { id: 'pdf_merge', name: 'Merge PDFs', category: 'PDF & Documents', desc: 'Combine' },
  { id: 'clipboard_manager', name: 'Clipboard & Snippets Studio', category: 'Developer & network', desc: 'History' },
  { id: 'bank_statement', name: 'Bank Statement Extractor', category: 'PDF & Documents', desc: 'To Excel' },
] };
const ACTIVE_STATUS = { activation_id: 'dGWuTkBfdEVWjS4Qh39fJA', edition: 'paid', features: [], device_slots_used: 1, device_slots_allowed: 3, last_checked_epoch: 1_795_171_937, offline_capable: true };
const OVERDUE_STATUS = { ...ACTIVE_STATUS, check_overdue: true, offline_until_epoch: 1_795_171_937 + 3 * 86400 };
const shortDate = epoch => new Date(epoch * 1000).toLocaleDateString([], { day: 'numeric', month: 'short', year: 'numeric' });
const refuse = why => ({ __throw: why });

// Opens the app. `native` answers the shell's commands by name (a value, a function of the arguments, or refuse(why));
// `shell: false` is a page with no native shell at all.
async function open({ state = 'locked', native = {}, routes = {}, release = { profile: 'development', tool_ids: [] }, shell = true } = {}) {
  const answers = { license_state: state, ...native };
  const invoke = async (cmd, args) => {
    const a = typeof answers[cmd] === 'function' ? await answers[cmd](args) : answers[cmd];
    if (a && a.__throw !== undefined) throw a.__throw;
    return a === undefined ? null : a;
  };
  const app = startParityPage(js, { invoke: shell ? invoke : null, routes: { '/api/release': release, '/api/tools/search': CATALOGUE, ...routes } });
  assert.deepEqual(app.thrown, []);
  app.answers = answers;
  app.settle = async () => { for (let i = 0; i < 3; i++) { app.runTimers(0); await app.tick(); } };
  app.sent = cmd => app.calls.filter(c => c.cmd === cmd);
  app.toast = () => app.el('#toastt').textContent;
  await app.settle();
  return app;
}
const text = el => (el ? el.textContent.replace(/\s+/g, ' ').trim() : null);
// Values made inside the page belong to its realm: compared as plain data.
const plain = v => JSON.parse(JSON.stringify(v));
const buttons = html => (html.match(/<button\b/g) || []).length;

/* ── what is free, and what a Mac without a licence may do ── */

test('free and paid follow the catalogue category for every tool in the registry, with the tools that are paid or free by id', () => {
  const files = ['officekit/engines/engine_comms.py', ...fs.readdirSync(path.join(root, 'officekit/tool_catalog')).filter(f => f.endsWith('.py') && !f.startsWith('__')).map(f => `officekit/tool_catalog/${f}`)];
  const registry = [];
  for (const file of files) {
    let src = fs.readFileSync(path.join(root, file), 'utf8');
    if (file.endsWith('engine_comms.py')) src = src.slice(src.indexOf('TOOL_REGISTRY = ['), src.indexOf('\n]\n', src.indexOf('TOOL_REGISTRY = [')));
    for (const m of src.matchAll(/\{\s*"id":\s*"([a-z0-9_]+)"[^{}]*?"category":\s*"([^"]+)"/g)) registry.push({ id: m[1], c: m[2] });
  }
  assert.ok(registry.length > 100, `registry parse found only ${registry.length} tools`);
  const window = {};
  vm.runInNewContext(fs.readFileSync(path.join(root, 'ui/data/catalogue.js'), 'utf8'), { window });
  const FREE = ['Calculators', 'Unit Converters', 'Developer & network'];
  // In a free category but paid (owner decisions 2026-10-22 and 2026-12-04; their native commands are all Paid).
  const PAID_BY_ID = ['clipboard_manager', 'global_launcher', 'network_diagnostics', 'network_dns', 'network_ping', 'network_interfaces'];
  const categories = new Set(registry.map(t => t.c));
  for (const c of FREE) assert.ok(categories.has(c), `the catalogue still has the free category ${c}`);
  for (const t of registry) {
    const expected = t.id === 'qr_generator' || (FREE.includes(t.c) && !PAID_BY_ID.includes(t.id));
    assert.equal(window.OfficeKitCatalogue.isFree(t), expected, `${t.id} (${t.c})`);
  }
  for (const id of PAID_BY_ID) assert.ok(registry.some(t => t.id === id), `${id} is still in the registry`);
  assert.equal(window.OfficeKitCatalogue.isFree({ id: 'pdf_merge', c: 'PDF & Documents' }), false);
});

test('without a licence a paid action asks to activate and names what it was for; a free tool runs; an activated Mac is never asked', async () => {
  for (const state of ['locked', 'expired', 'revoked', 'removed']) {
    const app = await open({ state });
    assert.equal(app.run('st.lic'), state);
    assert.equal(app.run('unlocked()'), false, state);
    assert.equal(app.run('canRun(BYID.loan_emi)'), true, `${state}: a calculator runs`);
    assert.equal(app.run('canRun(BYID.pdf_merge)'), false, `${state}: Merge PDFs does not`);
    assert.equal(app.run('canRun(BYID.clipboard_manager)'), false, `${state}: the clipboard studio is paid though its category is free`);
    let went = 0; app.page.__went = () => { went++; };
    assert.equal(app.run("gate('Merge PDFs','pdf',()=>window.__went())"), false, state);
    assert.equal(went, 0);
    assert.equal(app.run('st.view'), 'activate', `${state}: the Activate page opens`);
    assert.match(app.el('#v-activate').innerHTML, /Merge PDFs opens as soon as you’re done\./);
  }
  for (const state of ['active']) {
    const app = await open({ state, native: { license_status: ACTIVE_STATUS } });
    assert.equal(app.run("gate('Merge PDFs','pdf')"), true);
    assert.equal(app.run('canRun(BYID.pdf_merge)'), true);
    assert.notEqual(app.run('st.view'), 'activate');
  }
  // No native shell (a browser): nothing is gated in the window; the sidecar still refuses.
  const web = await open({ shell: false });
  assert.equal(web.run('st.lic'), 'none');
  assert.equal(web.run("gate('Merge PDFs','pdf')"), true);
});

test('a press while the licence is still being checked waits: it goes on when the answer is active, and asks to activate when it is not', async () => {
  for (const [answer, proceeds] of [['active', true], ['locked', false]]) {
    let say; const held = new Promise(resolve => { say = resolve; });
    const app = await open({ native: { license_state: () => held, license_status: ACTIVE_STATUS } });
    assert.equal(app.run('st.lic'), 'checking');
    assert.equal(app.run('canRun(BYID.loan_emi)'), true, 'a free tool does not wait');
    assert.equal(app.run('canRun(BYID.pdf_merge)'), false);
    let went = 0; app.page.__went = () => { went++; };
    assert.equal(app.run("gate('Merge PDFs','pdf',()=>window.__went())"), false);
    assert.notEqual(app.run('st.view'), 'activate', 'no Activate page while the check runs');
    assert.equal(went, 0);
    say(answer); await app.settle();
    assert.equal(app.run('st.lic'), answer);
    assert.equal(went, proceeds ? 1 : 0);
    assert.equal(app.run('st.view') === 'activate', !proceeds);
  }
});

test('until the build says which release it is, the licence reads as checking and nothing paid starts', async () => {
  const app = await open({ state: 'active', routes: { '/api/release': () => new Promise(() => {}) } });
  assert.equal(app.run('st.lic'), 'checking');
  assert.equal(app.run("gate('Merge PDFs','pdf')"), false);
  assert.equal(app.sent('license_state').length, 0, 'the native state is not read before the release answers');
  assert.ok(!app.requests.includes('/api/system/check-update'));
});

test('a release answer that is not a known profile is not trusted: the Mac still follows its licence', async () => {
  for (const release of [null, {}, { profile: 'paid', tool_ids: [] }, { profile: 'private-beta', tool_ids: [] }, { profile: 'development', tool_ids: ['loan_emi'] }, { profile: 'private-beta' }]) {
    const app = await open({ state: 'locked', release });
    assert.equal(app.run('st.lic'), 'locked', JSON.stringify(release));
    assert.equal(app.run('PG.lic.noBuy'), false);
    assert.ok(!app.requests.includes('/api/system/check-update'), 'and no update is looked for');
  }
});

test('a private beta has no licence gate and sells nothing; it lists only the tools the API lists', async () => {
  const app = await open({ state: 'locked', release: { profile: 'private-beta', tool_ids: ['loan_emi', 'pdf_merge'] } });
  assert.equal(app.run('st.lic'), 'none');
  assert.equal(app.sent('license_state').length, 0);
  assert.equal(app.run('PG.lic.noBuy'), true);
  assert.deepEqual(plain(app.run('Object.keys(BYID)')).sort(), CATALOGUE.tools.map(t => t.id).sort(), 'the window knows no tool the catalogue did not send');
  app.run("nav({view:'unlock'})");
  assert.doesNotMatch(app.el('#v-unlock').innerHTML, /data-act="buy"|Buy now/);
  assert.match(app.el('#v-unlock').innerHTML, /Activate a key you already have\./);
  app.run('activate()');
  assert.doesNotMatch(app.el('#v-activate').innerHTML, /data-act="buy"|Buy now/);
  app.run('helpMenu()');
  const version = app.el('#helpmenu .ok-ver');
  assert.match(version.textContent, /^Version [\d.]+ · Private beta$/);
  assert.equal(version.disabled, true, 'the version row opens no licence sheet');
  assert.equal(app.el('#helpmenu [data-act="update"]').__state.removed, true, 'a private beta is never offered an update');
});

test('before the catalogue answers the window lists no tool at all, so none can be opened that the build does not have', async () => {
  const app = await open({ state: 'active', native: { license_status: ACTIVE_STATUS }, routes: { '/api/tools/search': () => new Promise(() => {}) } });
  assert.deepEqual(plain(app.run('Object.keys(BYID)')), []);
  assert.equal(app.run('TOOLS.length'), 0);
});

test('opening a listed tool records it as recent', async () => {
  const app = await open({ state: 'active', native: { license_status: ACTIVE_STATUS } });
  app.run("nav({view:'tool',tool:'bank_statement'})");
  assert.equal(app.run('st.recent[0]'), 'bank_statement');
});

test('inside a paid surface a control asks to activate, while closing and moving around stay free', async () => {
  const app = await open({ state: 'locked' });
  const pressed = app.click('button[data-qk="stt"]', '#qc');
  assert.equal(pressed.defaultPrevented, true);
  assert.equal(pressed.stopped, true, 'no other listener sees the press');
  assert.equal(app.run('st.view'), 'activate');
  assert.match(app.el('#v-activate').innerHTML, /Quick controls opens as soon as you’re done\./);
  const hit = (...chain) => app.run('roHit')(app.target(...chain));
  assert.equal(hit('button', '#wall'), null, 'outside those surfaces nothing is held');
  for (const free of ['button[data-act="close"]', 'a[data-act="activate"]', 'a[data-act="buy"]', 'button[role="tab"]', 'input[type="search"]', { sel: 'button', text: 'Done' }]) {
    assert.equal(hit(free, '#qc'), null, `${JSON.stringify(free)} stays free`);
  }
  assert.equal(hit('button[role="switch"]', '#qc').label, 'Quick controls');
  assert.equal(hit('input', '#launcher').label, 'The launcher');
  // A paid Settings page can be read; its controls are held. General is not a paid page.
  const settings = ['button[role="switch"]', 'div', 'div.settings', '#v-settings'];
  app.run("st.sset='clipboard'");
  assert.equal(hit(...settings).label, 'Clipboard & snippets settings');
  app.run("st.sset='general'");
  assert.equal(hit(...settings), null);
  const active = await open({ state: 'active', native: { license_status: ACTIVE_STATUS } });
  assert.equal(active.run('roHit')(active.target('button[role="switch"]', '#qc')), null, 'activated: nothing is held');
});

/* ── what each state says ── */

test('each licence state says its approved words, in its tone, with no button in the notice; the bar offers the one way forward', async () => {
  const FREE = 'This Mac’s readings, the calculators, unit converters, QR code and most developer tools stay free. Support stays available.';
  const COPY = {
    checking: ['', 'Checking your license.', '', 'Checking', 'activate'],
    expired: ['warn', 'Connect to the internet to keep using OfficeKit.', `OfficeKit couldn’t check your license for 60 days. It checks again by itself as soon as this Mac is online, or use Check now. ${FREE}`, 'Check now', 'checknow'],
    revoked: ['err', 'This license is no longer active.', `It was refunded or revoked. If that looks wrong, contact us with the Help button and we will sort it out. ${FREE}`, 'Activate', 'activate'],
    removed: ['', 'This Mac was removed from your license.', 'It was deactivated from another place, or the license was reset. If you still want OfficeKit here, activate again with your email and current key. Lost your key? Reset your license on officekit.app ↗.', 'Activate', 'activate'],
  };
  for (const [state, [tone, title, more, word, act]] of Object.entries(COPY)) {
    const app = await open({ state: state === 'checking' ? 'locked' : state });
    if (state === 'checking') app.run("setLic('checking',true)");
    const n = app.el('#notice'), pill = app.el('#pg-pill');
    assert.equal(n.hidden, false, state);
    assert.equal(n.className.trim(), `notice pg-notice ${tone}`.trim(), `${state} tone`);
    assert.equal(text(n), `${title}${more ? ` ${more}` : ''}`, `${state} words`);
    assert.doesNotMatch(n.innerHTML, /<button/, `${state}: the notice has no button`);
    assert.equal(/class="spin/.test(n.innerHTML), state === 'checking', 'only the checking notice spins');
    assert.equal(pill.hidden, false);
    assert.equal(text(pill), word, `${state} pill`);
    assert.equal(pill.dataset.act, act);
    assert.equal(pill.disabled, state === 'checking', 'the pill cannot be pressed while checking');
    assert.equal(pill.getAttribute('aria-busy'), state === 'checking' ? 'true' : null);
  }
  // Never activated: no notice and no pill. The bar's "Get a key" link leads to the Activate page instead.
  const locked = await open({ state: 'locked' });
  assert.equal(locked.el('#notice').hidden, true);
  assert.equal(locked.el('#pg-pill').hidden, true);
  locked.run("nav({view:'tools'})");
  assert.equal(locked.el('#getkey').hidden, false);
  assert.match(fs.readFileSync(path.join(root, 'dist-ui/index.html'), 'utf8'), /<a class="link getkey" id="getkey" data-act="activate" hidden>Get a key<\/a>/);
});

test('an activated Mac shows no notice, no pill and no Get a key link; the ? menu says Activated and offers the update check', async () => {
  const app = await open({ state: 'revoked', native: { license_status: ACTIVE_STATUS } });
  assert.equal(app.el('#notice').hidden, false);
  app.events['license-state-changed']({ payload: 'active' });
  await app.settle();
  assert.equal(app.run('st.lic'), 'active');
  assert.equal(app.el('#notice').hidden, true);
  assert.equal(app.el('#pg-pill').hidden, true);
  assert.equal(app.el('#getkey').hidden, true);
  app.run('helpMenu()');
  const menu = app.el('#helpmenu').innerHTML;
  assert.match(menu, /data-act="update">Check for updates…<\/button>/);
  assert.match(menu, /data-act="licence">Version [\d.]+ · Activated<\/button>/);
  assert.doesNotMatch(menu, /\d of \d/, 'no device counts outside the details');
});

test('the ? menu of a Mac without a licence has no update entry and leads to Activate; an expired one leads to Check now', async () => {
  const locked = await open({ state: 'locked' });
  locked.run('helpMenu()');
  assert.doesNotMatch(locked.el('#helpmenu').innerHTML, /data-act="update"/);
  assert.match(locked.el('#helpmenu').innerHTML, /data-act="activate">Version [\d.]+ · Not activated/);
  const expired = await open({ state: 'expired' });
  expired.run('helpMenu()');
  assert.match(expired.el('#helpmenu').innerHTML, /data-act="checknow">Version [\d.]+ · Licence expired/);
});

test('the amber strip shows for an activated licence in its last week only, with both dates and no button', async () => {
  const app = await open({ state: 'active', native: { license_status: OVERDUE_STATUS } });
  const n = app.el('#notice');
  assert.equal(n.hidden, false);
  assert.match(n.className, /\bwarn\b/);
  assert.equal(text(n), `Connect to the internet within 7 days. OfficeKit hasn’t been able to check your license since ${shortDate(OVERDUE_STATUS.last_checked_epoch)}. Pro tools pause on ${shortDate(OVERDUE_STATUS.offline_until_epoch)} until it can.`);
  assert.doesNotMatch(n.innerHTML, /<button|data-act/);
  const fresh = await open({ state: 'active', native: { license_status: { ...ACTIVE_STATUS, check_overdue: false, offline_until_epoch: 1_795_171_937 + 60 * 86400 } } });
  assert.equal(fresh.el('#notice').hidden, true, 'a check that succeeded never shows the strip');
});

test('an activated app left open into its last week shows the strip on the next read, with no change of state', async () => {
  let status = ACTIVE_STATUS;
  const app = await open({ state: 'active', native: { license_status: () => status } });
  assert.equal(app.el('#notice').hidden, true);
  status = OVERDUE_STATUS;
  for (const l of app.listeners.window.focus) l.fn();
  await app.settle();
  assert.equal(app.run('st.lic'), 'active');
  assert.equal(app.el('#notice').hidden, false);
  assert.match(text(app.el('#notice')), /^Connect to the internet within 7 days\./);
});

/* ── Check now, the reset page and Buy ── */

test('Check now runs one check at a time, holds the pill busy meanwhile, and shows the state the shell then reports', async () => {
  let answer; const held = new Promise(resolve => { answer = resolve; });
  const app = await open({ state: 'expired', native: { license_check_now: () => held, license_status: ACTIVE_STATUS } });
  const pill = app.el('#pg-pill');
  const first = app.run('ACT.checknow()');
  app.run('ACT.checknow()');
  await app.tick();
  assert.equal(app.sent('license_check_now').length, 1, 'a second press starts no second check');
  assert.equal(pill.disabled, true);
  assert.equal(pill.getAttribute('aria-busy'), 'true');
  assert.equal(text(pill), 'Checking…');
  assert.notEqual(app.run('st.view'), 'activate', 'the check is not the Activate page');
  app.answers.license_state = 'active';
  answer('active'); await first; await app.settle();
  assert.equal(app.run('st.lic'), 'active');
  assert.equal(pill.hidden, true);
});

test('a Check now that fails says why, changes nothing and frees the pill; a removed answer shows the removed notice', async () => {
  const failing = await open({ state: 'expired', native: { license_check_now: refuse('The licensing service is unavailable. Try again when you are online.') } });
  await failing.run('ACT.checknow()'); await failing.settle();
  assert.equal(failing.run('st.lic'), 'expired');
  assert.equal(failing.toast(), 'The licensing service is unavailable. Try again when you are online.');
  assert.equal(failing.el('#pg-pill').disabled, false);
  assert.equal(failing.el('#pg-pill').getAttribute('aria-busy'), null);
  const silent = await open({ state: 'expired', native: { license_check_now: refuse({}) } });
  await silent.run('ACT.checknow()');
  assert.equal(silent.toast(), 'The license check could not be completed.');

  const removed = await open({ state: 'expired' });
  removed.answers.license_state = 'removed';
  await removed.run('ACT.checknow()'); await removed.settle();
  assert.equal(removed.run('st.lic'), 'removed');
  assert.equal(text(removed.el('#pg-pill')), 'Activate');
  assert.match(text(removed.el('#notice')), /^This Mac was removed from your license\./);
});

test('the removed notice opens the reset page through the shell, and Buy opens the checkout page; neither navigates the window', async () => {
  const app = await open({ state: 'removed' });
  assert.match(app.el('#notice').innerHTML, /<a class="link acc" data-act="pgreset">Reset your license on officekit\.app ↗<\/a>/);
  app.run('ACT.pgreset()'); app.run('ACT.buy()'); await app.settle();
  assert.equal(app.sent('open_license_reset_page').length, 1);
  assert.equal(app.sent('open_checkout_page').length, 1);
  assert.equal(app.page.location.href, 'http://127.0.0.1/');
  const stuck = await open({ state: 'locked', native: { open_checkout_page: refuse('no browser') } });
  stuck.run('ACT.buy()'); await stuck.settle();
  assert.match(stuck.toast(), /^Couldn’t open your browser\. Go to officekit\.app\/buy\./);
  const lib = fs.readFileSync(path.join(root, 'src-tauri/src/lib.rs'), 'utf8');
  assert.match(lib, /const CHECKOUT_PAGE_URL: &str = "https:\/\/officekit\.app\/buy";/);
  assert.match(lib, /fn open_checkout_page\(app: tauri::AppHandle\)/);
  assert.equal((lib.match(/open_checkout_page,/g) || []).length, 2, 'registered in both generate_handler lists');
});

test('Buy is offered only to a Mac the app knows has no licence', async () => {
  for (const state of ['locked', 'expired', 'revoked', 'removed']) {
    const app = await open({ state });
    app.run('licenceDetails()'); await app.settle();
    assert.match(app.el('#sheet').innerHTML, /data-act="buy">Buy now ↗<\/a>/, state);
  }
  const active = await open({ state: 'active', native: { license_status: ACTIVE_STATUS } });
  active.run('licenceDetails()'); await active.settle();
  assert.doesNotMatch(active.el('#sheet').innerHTML, /data-act="buy"|Buy now/);
  const web = await open({ shell: false });
  web.run('licenceDetails()'); await web.settle();
  assert.doesNotMatch(web.el('#sheet').innerHTML, /data-act="buy"|Buy now/);
});

test('the License page offers checkout and activation, within three buttons, and invents no price or plan', async () => {
  const app = await open({ state: 'locked' });
  app.run("nav({view:'unlock'})");
  const page = app.el('#v-unlock').innerHTML;
  assert.match(page, /<h1>Your OfficeKit license<\/h1><p>Buy a license on officekit\.app, or activate a key you already have\.<\/p>/);
  assert.match(page, />Unlock every tool<\/h2>/);
  assert.match(page, /One-time payment; your key arrives by email right after checkout\./);
  assert.match(page, /<button class="btn primary" data-act="buy">Buy now ↗<\/button><button class="btn" data-act="activate">Activate a license key<\/button>/);
  assert.ok(buttons(page) <= 3, `${buttons(page)} buttons`);
  assert.doesNotMatch(page, /mockCheckout|\$\d|QBO|OFX|Turbo Server|Unlimited Bank Statement|OCR priority|Save \d+%|limited slots/i);
});

/* ── the Activate page ── */

async function activatePage(native, { email = '  buyer@example.com  ', key = '  OK1.key.secret  ', state = 'locked', shell = true } = {}) {
  const app = await open({ state, native, shell });
  app.run('activate()');
  app.el('#a-email').value = email; app.el('#a-key').value = key;
  app.focused.length = 0;
  app.submit = async () => { const done = app.run('doActivate()'); await app.tick(); return done; };
  return app;
}

test('the Activate page asks for the purchase email above the key, offers Buy in its text, and shows one button', async () => {
  const app = await activatePage({});
  const page = app.el('#v-activate').innerHTML;
  assert.match(page, /<h1>Activate OfficeKit<\/h1>/);
  assert.match(page, /<label for="a-email">Purchase email<\/label>/);
  const email = page.match(/<input id="a-email"[^>]*>/)[0], key = page.match(/<input id="a-key"[^>]*>/)[0];
  for (const want of [/type="email"/, /autocomplete="email"/, /maxlength="254"/, /aria-describedby="amsg"/]) assert.match(email, want);
  assert.match(key, /type="password"/);
  assert.ok(page.indexOf('id="a-email"') < page.indexOf('id="a-key"'), 'the email comes before the key');
  assert.match(page, /<p class="amsg" id="amsg" role="status" aria-live="polite"><\/p>/);
  assert.match(page, /No license key yet\? <a class="link" data-act="buy">Buy now ↗<\/a>/);
  assert.equal(buttons(page), 1, 'Activate license only');
  assert.match(page, /Your email and key are not saved\./);
});

test('activation sends the trimmed email and key to the shell, says what it is doing, then clears both and reads the state again', async () => {
  let during = null, app = null;
  app = await activatePage({ license_activate: () => { during = app.el('#amsg').textContent; app.answers.license_state = 'active'; return { device_slots_used: 1, device_slots_allowed: 3 }; }, license_status: ACTIVE_STATUS });
  const reads = app.sent('license_state').length;
  await app.submit(); await app.settle();
  assert.deepEqual(plain(app.sent('license_activate').map(c => c.args)), [{ email: 'buyer@example.com', licenseKey: 'OK1.key.secret' }]);
  assert.equal(during, 'Verifying your email and key, and binding this device securely…');
  assert.equal(app.el('#a-email').value, '');
  assert.equal(app.el('#a-key').value, '');
  assert.ok(app.sent('license_state').length > reads, 'the state is read again after activating');
  assert.equal(app.run('st.lic'), 'active');
  assert.equal(app.run('`${LIC.used}/${LIC.allowed}`'), '1/3');
  assert.ok(!app.requests.some(r => /license/.test(r)), 'no local HTTP route is asked to activate');
});

test('an activation the shell refuses keeps its words on screen and keeps what was typed', async () => {
  const app = await activatePage({ license_activate: refuse('The email or license key is not valid. Check both and try again.') });
  await app.submit(); await app.settle();
  assert.equal(app.sent('license_activate').length, 1);
  assert.equal(app.el('#amsg').textContent, 'The email or license key is not valid. Check both and try again.');
  assert.match(app.el('#amsg').className, /\berr\b/);
  assert.equal(app.el('#a-email').value, '  buyer@example.com  ');
  assert.equal(app.el('#a-key').value, '  OK1.key.secret  ');
  assert.equal(app.el('#a-go').disabled, false);
  assert.equal(app.run('st.lic'), 'locked');
  const error = await activatePage({ license_activate: refuse(new Error('The licensing service is unavailable. Try again when you are online.')) });
  await error.submit(); await error.settle();
  assert.equal(error.el('#amsg').textContent, 'The licensing service is unavailable. Try again when you are online.');
  const nothing = await activatePage({ license_activate: refuse({}) });
  await nothing.submit(); await nothing.settle();
  assert.equal(nothing.el('#amsg').textContent, 'Activation could not be completed. Try again.');
});

test('an empty or malformed email stops the submit at the email field and never reaches the shell', async () => {
  for (const email of ['', '   ', 'buyer', 'buyer@', '@example.com', 'buyer@example', 'bu yer@example.com', 'a@b@example.com', `${'a'.repeat(250)}@example.com`]) {
    const app = await activatePage({ license_activate: { device_slots_used: 1, device_slots_allowed: 1 } }, { email });
    await app.submit();
    assert.equal(app.sent('license_activate').length, 0, `sent for ${JSON.stringify(email)}`);
    assert.deepEqual(app.focused, ['#a-email']);
    assert.equal(app.el('#amsg').textContent, 'Enter the email you purchased with to continue.');
    assert.equal(app.el('#a-email').getAttribute('aria-invalid'), 'true');
    assert.equal(app.el('#a-key').value, '  OK1.key.secret  ');
  }
});

test('an email of 254 characters is sent and one of 255 is not; the next good submit clears the invalid mark', async () => {
  const ofLength = n => `${'a'.repeat(n - '@example.com'.length)}@example.com`;
  const ok = await activatePage({ license_activate: { device_slots_used: 1, device_slots_allowed: 1 } }, { email: ofLength(254) });
  await ok.submit(); await ok.settle();
  assert.equal(ok.sent('license_activate')[0].args.email.length, 254);
  const long = await activatePage({ license_activate: { device_slots_used: 1, device_slots_allowed: 1 } }, { email: ofLength(255) });
  await long.submit();
  assert.equal(long.sent('license_activate').length, 0);
  assert.deepEqual(long.focused, ['#a-email']);
  assert.equal(long.el('#a-email').getAttribute('aria-invalid'), 'true');
  long.el('#a-email').value = 'buyer@example.com';
  await long.submit(); await long.settle();
  assert.equal(long.el('#a-email').getAttribute('aria-invalid'), null);
  assert.equal(long.sent('license_activate').length, 1);
});

test('an empty key stops the submit at the key field once the email is valid', async () => {
  const app = await activatePage({ license_activate: {} }, { key: '   ' });
  await app.submit();
  assert.equal(app.sent('license_activate').length, 0);
  assert.deepEqual(app.focused, ['#a-key']);
  assert.equal(app.el('#amsg').textContent, 'Enter your license key to continue.');
});

test('leaving the Activate page drops the email and key that were typed there', async () => {
  const app = await activatePage({ license_activate: refuse('The email or license key is not valid. Check both and try again.') });
  await app.submit(); await app.settle();
  app.run("show('tools')");
  assert.equal(app.el('#a-email').value, '');
  assert.equal(app.el('#a-key').value, '');
});

/* ── License details and removing this Mac ── */

test('the details read the licence record afresh each time they open, and show the counts, the check time and a short id', async () => {
  const app = await open({ state: 'active', native: { license_status: ACTIVE_STATUS } });
  const before = app.sent('license_status').length;
  app.run('licenceDetails()'); await app.settle();
  app.run('licenceDetails()'); await app.settle();
  assert.equal(app.sent('license_status').length, before + 2);
  const sheet = app.el('#sheet').innerHTML;
  assert.match(sheet, /<h2>OfficeKit is activated<\/h2>/);
  assert.match(sheet, /<dt>Edition<\/dt><dd>Paid<\/dd><dt>Macs<\/dt><dd>1 of 3 in use<\/dd><dt>Last checked<\/dt><dd>[^<]*2026[^<]*<\/dd><dt>Activation ID<\/dt><dd><span class="mono">dGWuTk…9fJA<\/span><\/dd>/);
  assert.doesNotMatch(sheet, /Works offline/, 'the offline row shows only while checks fall behind');
  assert.doesNotMatch(sheet, /dGWuTkBfdEVWjS4Qh39fJA/, 'the full id is not on screen');
  assert.equal(buttons(sheet), 2, 'Copy details and Close; Deactivate this Mac is a link');
  assert.match(sheet, /<a class="link red pg-left" data-act="deactivate">Deactivate this Mac…<\/a>/);
  const overdue = await open({ state: 'active', native: { license_status: OVERDUE_STATUS } });
  overdue.run('licenceDetails()'); await overdue.settle();
  assert.match(overdue.el('#sheet').innerHTML, new RegExp(`<dt>Works offline</dt><dd>Until ${shortDate(OVERDUE_STATUS.offline_until_epoch)}</dd>`));
});

test('details that cannot be read say so, show dashes and offer nothing to copy', async () => {
  for (const license_status of [refuse(new Error('native failed')), null, 'nonsense']) {
    const app = await open({ state: 'active', native: { license_status } });
    let copied = null; app.page.navigator.clipboard = { writeText: async t => { copied = t; } };
    app.run('licenceDetails()'); await app.settle();
    const sheet = app.el('#sheet').innerHTML;
    assert.match(sheet, /<dt>Devices<\/dt><dd>—<\/dd><dt>Last checked<\/dt><dd>—<\/dd><dt>Activation ID<\/dt><dd>—<\/dd>/);
    assert.match(sheet, /License details are unavailable right now\./);
    assert.doesNotMatch(sheet, /data-act="copydetails"/);
    await app.run('ACT.copydetails()');
    assert.equal(copied, null);
    assert.equal(app.el('#ok-ldmsg').textContent, 'Could not copy the license details.');
  }
});

test('Copy details copies every row with the full activation id and never an email or key; a clipboard that refuses is reported', async () => {
  const app = await open({ state: 'active', native: { license_status: ACTIVE_STATUS } });
  let copied = ''; app.page.navigator.clipboard = { writeText: async t => { copied = t; } };
  app.run('licenceDetails()'); await app.settle();
  await app.run('ACT.copydetails()');
  assert.equal(app.el('#ok-ldmsg').textContent, 'License details copied.');
  const lines = copied.split('\n');
  assert.deepEqual(lines.slice(0, 4), ['OfficeKit license', 'Status: Activated', 'Edition: Paid', 'Devices: 1 of 3 used']);
  assert.ok(lines.some(l => l.startsWith('Last checked: ')));
  assert.ok(!lines.some(l => l.startsWith('Works offline')));
  assert.ok(lines.includes('Activation ID: dGWuTkBfdEVWjS4Qh39fJA'));
  assert.ok(!/@|OK1\./.test(copied));
  app.page.navigator.clipboard = { writeText: async () => { throw new Error('denied'); } };
  await app.run('ACT.copydetails()');
  assert.equal(app.el('#ok-ldmsg').textContent, 'Could not copy the license details.');
  app.page.navigator.clipboard = {};
  await app.run('ACT.copydetails()');
  assert.equal(app.el('#ok-ldmsg').textContent, 'Could not copy the license details.');
});

test('removing this Mac asks for the email and key again, tells the shell first, and a failure changes nothing', async () => {
  const app = await open({ state: 'active', native: { license_status: ACTIVE_STATUS, license_deactivate: () => { app.answers.license_state = 'locked'; return null; } } });
  app.run('deactivate()');
  const sheet = app.el('#sheet').innerHTML;
  assert.match(sheet, /<h2>Deactivate OfficeKit on this Mac\?<\/h2>/);
  assert.equal(buttons(sheet), 2, 'Cancel and Deactivate');
  app.run('ACT.dodeactivate()'); await app.tick();
  assert.equal(app.sent('license_deactivate').length, 0, 'nothing is sent without the email');
  assert.equal(app.el('#dmsg').textContent, 'Enter the email you purchased with to continue.');
  app.el('#d-email').value = ' buyer@example.com '; app.el('#d-key').value = ' OK1.key.secret ';
  await app.run('ACT.dodeactivate()'); await app.settle();
  assert.deepEqual(plain(app.sent('license_deactivate').map(c => c.args)), [{ email: 'buyer@example.com', licenseKey: 'OK1.key.secret' }]);
  assert.equal(app.el('#d-email').value, '');
  assert.equal(app.el('#d-key').value, '');
  assert.equal(app.run('st.lic'), 'locked');
  assert.equal(app.toast(), 'This Mac was deactivated. The free tools keep working.');

  const offline = await open({ state: 'active', native: { license_status: ACTIVE_STATUS, license_deactivate: refuse('The licensing service is unavailable. Try again when you are online.') } });
  offline.run('deactivate()');
  offline.el('#d-email').value = 'buyer@example.com'; offline.el('#d-key').value = 'OK1.key.secret';
  await offline.run('ACT.dodeactivate()'); await offline.settle();
  assert.equal(offline.el('#dmsg').textContent, 'Could not reach the licensing service. Nothing was changed and this Mac is still activated. Try again when you are online.');
  assert.equal(offline.run('st.lic'), 'active');
  assert.equal(offline.el('#d-go').textContent, 'Try again');
});

/* ── what waits for the licence ── */

test('no update is looked for while the Mac has no licence; the check runs once when it becomes active', async () => {
  const app = await open({ state: 'locked', native: { license_status: ACTIVE_STATUS }, routes: { '/api/system/check-update': { status: 'ok', update_available: false, current_version: '1.1.2' } } });
  const checks = () => app.requests.filter(r => r === '/api/system/check-update').length;
  assert.equal(checks(), 0, 'no launch check while locked');
  app.run('ACT.update()'); await app.settle();
  assert.equal(checks(), 0, 'and none when asked for by hand');
  for (const state of ['expired', 'revoked', 'checking']) { app.run(`setLic('${state}',true)`); app.run('ACT.update()'); await app.settle(); }
  assert.equal(checks(), 0);
  app.events['license-state-changed']({ payload: 'active' }); await app.settle();
  assert.equal(checks(), 1, 'the launch check runs on activation');
  app.events['license-state-changed']({ payload: 'expired' }); app.events['license-state-changed']({ payload: 'active' }); await app.settle();
  assert.equal(checks(), 1, 'and only once');
});

test('an activated launch checks for an update straight away, and so does a page with no native shell', async () => {
  const routes = { '/api/system/check-update': { status: 'ok', update_available: false, current_version: '1.1.2' } };
  const active = await open({ state: 'active', native: { license_status: ACTIVE_STATUS }, routes });
  assert.equal(active.requests.filter(r => r === '/api/system/check-update').length, 1);
  const web = await open({ shell: false, routes });
  assert.equal(web.requests.filter(r => r === '/api/system/check-update').length, 1);
});

test('the paid start-up settings are sent to the shell only once the Mac is activated, and again after a later activation', async () => {
  const app = await open({ state: 'locked', native: { license_status: ACTIVE_STATUS } });
  const sent = () => ['screenshot_shortcut_configure', 'window_snap_set_edge_enabled'].map(c => app.sent(c).length);
  assert.deepEqual(sent(), [0, 0], 'nothing while locked');
  app.events['license-state-changed']({ payload: 'checking' }); await app.settle();
  assert.deepEqual(sent(), [0, 0], 'nothing while checking');
  app.events['license-state-changed']({ payload: 'active' }); await app.settle();
  assert.deepEqual(sent(), [1, 1]);
  assert.deepEqual(plain(app.sent('window_snap_set_edge_enabled')[0].args), { enabled: true });
  for (const l of app.listeners.window.focus) l.fn();
  await app.settle();
  assert.deepEqual(sent(), [1, 1], 'a repeated active read does not send them again');
  app.events['license-state-changed']({ payload: 'expired' }); app.events['license-state-changed']({ payload: 'active' }); await app.settle();
  assert.deepEqual(sent(), [2, 2], 'a later re-activation sends them once more');
});

test('a licence refusal is never shown as an error with Report bug', async () => {
  const app = await open({ state: 'locked' });
  app.el('#toastt').textContent = '';
  app.page.OfficeKitToastError('license_required');
  assert.equal(app.el('#toastt').textContent, '');
  app.page.OfficeKitToastError('The file could not be read.');
  assert.match(app.el('#toastt').innerHTML, /^The file could not be read\. <a class="link ok-rb"[^>]*data-ok-bug="toast"/);
});

test('a tool row and a search row say Needs a key only for a tool this Mac cannot run', async () => {
  const locked = await open({ state: 'revoked' });
  assert.match(locked.run('nlLock(BYID.pdf_merge)'), /aria-label="Needs a key"/);
  assert.equal(locked.run('nlLock(BYID.loan_emi)'), '');
  assert.match(locked.run('lockLine(BYID.pdf_merge)'), /is part of the full version\. Look around freely; running it asks you to activate\.<\/span><a class="link acc" data-act="activate">Activate<\/a>/);
  assert.equal(locked.run('lockLine(BYID.loan_emi)'), '');
  const active = await open({ state: 'active', native: { license_status: ACTIVE_STATUS } });
  assert.equal(active.run('nlLock(BYID.pdf_merge)'), '');
  assert.equal(active.run('lockLine(BYID.pdf_merge)'), '');
});

/* ── packaging (native and build, unchanged by the redesign) ── */

test('a private beta build carries its scope manifest, and the release profile is compiled in, not chosen by the window', () => {
  const read = file => fs.readFileSync(path.join(root, file), 'utf8');
  assert.match(read('scripts/build-backend-sidecar.mjs'), /release-profile\.json/);
  assert.match(read('src-tauri/src/backend_process.rs'), /\.env\(\s*"OFFICEKIT_RELEASE_PROFILE",\s*env!\("OFFICEKIT_RELEASE_PROFILE"\),?\s*\)/);
  assert.match(read('src-tauri/src/lib.rs'), /if dictation_commands_enabled\(env!\("OFFICEKIT_RELEASE_PROFILE"\)\)/);
  assert.match(read('src-tauri/build.rs'), /cargo:rerun-if-env-changed=OFFICEKIT_RELEASE_PROFILE/);
});
