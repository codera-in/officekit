import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { buildBundle, startParityPage } from './helpers/parity-page.mjs';

// The licence and shell behaviours of the released 1.0.190 page that the redesigned window had lost (the "Gaps" of
// docs/parity/test-migration/node-shell-settings-security.md and browser-shell-settings-system.md), restored. The whole
// bundle is started on a stand-in page with a native shell and an API the test answers, as in app-licence-parity.
// None of them loosens the gate: while the state is unknown a paid action is held, and the API and shell refuse anyway.
const root = new URL('..', import.meta.url).pathname;
const js = await buildBundle();

const CATALOGUE = { tools: [
  { id: 'loan_emi', name: 'Loan EMI', category: 'Calculators', desc: 'Monthly payment' },
  { id: 'pdf_merge', name: 'Merge PDFs', category: 'PDF & Documents', desc: 'Combine' },
] };
const ACTIVE_STATUS = { activation_id: 'dGWuTkBfdEVWjS4Qh39fJA', edition: 'paid', features: [], device_slots_used: 1, device_slots_allowed: 3, last_checked_epoch: 1_795_171_937, offline_capable: true };
const REFUSED = { __status: 403, body: { error: { code: 'license_required', message: 'An active OfficeKit licence is required.' } } };

async function open({ state = 'locked', native = {}, routes = {}, release = { profile: 'development', tool_ids: [] }, shell = true } = {}) {
  const answers = { license_state: state, license_status: ACTIVE_STATUS, ...native };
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
  await app.settle();
  return app;
}
const text = el => (el ? el.textContent.replace(/\s+/g, ' ').trim() : null);

/* ── a refusal for want of a licence re-reads the licence state (legacy locked-app-ui "license_required rejections and
   403 responses are recognised and re-read the state quietly") ── */

test('a 403 from the local API that says license_required re-reads the licence state at once; the answer is passed on untouched', async () => {
  const app = await open({ state: 'active', routes: { '/api/paid': REFUSED, '/api/forbidden': { __status: 403, body: { detail: 'forbidden' } }, '/api/fine': { error: { code: 'license_required' } }, '/api/empty': { __status: 403, body: null } } });
  assert.equal(app.run('st.lic'), 'active');
  const reads = () => app.sent('license_state').length;
  // The licence went while the window was open: the shell has not said so, the API refuses.
  app.answers.license_state = 'locked';
  const before = reads();
  const response = await app.page.fetch('/api/paid');
  assert.equal(response.status, 403, 'the caller still gets the refusal');
  assert.deepEqual(await response.json(), REFUSED.body);
  await app.settle();
  assert.equal(reads(), before + 1, 'one read of the native state');
  assert.equal(app.run('st.lic'), 'locked', 'and the window is now locked');
  assert.equal(app.run("gate('Merge PDFs','pdf')"), false);
  // Another 403, a 200 that only carries the words, and a 403 with no body are not licence refusals.
  for (const other of ['/api/forbidden', '/api/fine', '/api/empty']) await app.page.fetch(other);
  await app.settle();
  assert.equal(reads(), before + 1, 'nothing else re-reads');
});

test('a native command rejected with license_required re-reads the state and is kept out of the console; other rejections are left alone', async () => {
  const app = await open({ state: 'active' });
  const heard = app.listeners.window.unhandledrejection || [];
  assert.equal(heard.length, 1, 'one listener for rejections nobody handled');
  const reads = () => app.sent('license_state').length;
  app.answers.license_state = 'revoked';
  let before = reads(), prevented = 0;
  for (const reason of ['license_required', new Error('license_required'), { code: 'license_required' }, { error: { code: 'license_required' } }]) {
    heard[0].fn({ reason, preventDefault() { prevented++; } });
    await app.settle();
    assert.equal(reads(), ++before, `re-read for ${JSON.stringify(reason)}`);
  }
  assert.equal(prevented, 4);
  assert.equal(app.run('st.lic'), 'revoked');
  for (const reason of ['other', new Error('nope'), null, undefined, 403, { code: 'x' }, {}]) heard[0].fn({ reason, preventDefault() { prevented += 10; } });
  await app.settle();
  assert.equal(prevented, 4, 'only the licence rejection is swallowed');
  assert.equal(reads(), before);
});

/* ── Buy now is offered only once the app knows this Mac has no licence (legacy locked-app-ui "Buy entries show only
   while the app knows it is unlicensed (AC9)") ── */

test('while the licence is still being checked nothing offers Buy now; it comes when the answer is that this Mac has no licence', async () => {
  const app = await open({ native: { license_state: () => new Promise(() => {}) } });
  assert.equal(app.run('st.lic'), 'checking');
  app.run('licenceDetails()'); await app.settle();
  const checking = app.el('#sheet').innerHTML;
  assert.match(checking, /Checking your license…/);
  assert.doesNotMatch(checking, /data-act="buy"|Buy now/, 'a paying user is not shown a price at launch');
  assert.match(checking, /<button class="btn primary" data-act="close">Close<\/button>/);
  // The Activate page, should it be opened meanwhile, keeps its Buy sentence in the markup but hidden.
  app.run("nav({view:'activate'})");
  assert.match(app.el('#v-activate').innerHTML, /<span data-pg-buy hidden>No license key yet\? <a class="link" data-act="buy">Buy now ↗<\/a><br><\/span>/);
  // The answer: no licence. The details now offer it (a real page redraws open details itself: gaps-licence.spec).
  app.events['license-state-changed']({ payload: 'locked' }); await app.settle();
  app.run('licenceDetails()'); await app.settle();
  assert.match(app.el('#sheet').innerHTML, /data-act="buy">Buy now ↗<\/a>/);
  app.run("nav({view:'start'})"); app.run("nav({view:'activate'})");
  assert.match(app.el('#v-activate').innerHTML, /<span data-pg-buy>No license key yet\? <a class="link" data-act="buy">Buy now ↗<\/a><br><\/span>/);
});

test('Buy now follows the state: offered when locked, expired, revoked or removed; never while checking, activated, or with no shell', async () => {
  const offered = { checking: false, active: false, locked: true, expired: true, revoked: true, removed: true };
  for (const [state, shown] of Object.entries(offered)) {
    const app = await open({ state: 'locked' });
    app.run(`setLic('${state}',true)`);
    assert.equal(app.run('pgBuys()'), shown, state);
  }
  const web = await open({ shell: false });
  assert.equal(web.run('st.lic'), 'none');
  assert.equal(web.run('pgBuys()'), false);
  // A build that sells nothing (private beta) offers it in no state.
  const beta = await open({ state: 'locked' });
  beta.run('PG.lic.noBuy=true');
  assert.equal(beta.run('pgBuys()'), false);
});

/* ── a licence check that never answers (legacy locked-app-ui "a tap while checking opens the modal when the result is
   locked, and when the check never finishes"; 1.0.190 waited 5 s, re-reading every 250 ms) ── */

// The page's timers are held by the stand-in page: one step runs what is due within a re-read interval.
const step = async app => { app.runTimers(250); await app.tick(); };

test('a licence check that never answers does not leave a press waiting for ever: after 5 s the Activate page opens and names what was asked for', async () => {
  for (const [how, license_state] of [['the shell keeps answering checking', 'checking'], ['the read never answers', () => new Promise(() => {})]]) {
    const app = await open({ native: { license_state } });
    assert.equal(app.run('st.lic'), 'checking', how);
    let went = 0; app.page.__went = () => { went++; };
    const reads = app.sent('license_state').length;
    assert.equal(app.run("gate('Merge PDFs','pdf',()=>window.__went())"), false, how);
    // For 19 re-reads (4.75 s) the press waits, as it does today.
    for (let i = 0; i < 19; i++) await step(app);
    assert.notEqual(app.run('st.view'), 'activate', `${how}: still waiting just before 5 s`);
    if (license_state === 'checking') assert.equal(app.sent('license_state').length, reads + 19, 'the state was read again each quarter second');
    await step(app);
    assert.equal(app.run('st.view'), 'activate', `${how}: the Activate page opens at 5 s`);
    assert.match(app.el('#v-activate').innerHTML, /Merge PDFs opens as soon as you’re done\./);
    // It fails closed: nothing went ahead, the state is still unknown, and a paid action is still held.
    assert.equal(went, 0, how);
    assert.equal(app.run('st.lic'), 'checking');
    assert.equal(app.run('canRun(BYID.pdf_merge)'), false);
    assert.equal(app.run("gate('Merge PDFs','pdf',()=>window.__went())"), false);
    assert.equal(went, 0);
    assert.match(app.el('#v-activate').innerHTML, /<span data-pg-buy hidden>/, 'and no Buy now while the state is unknown');
    // The wait is over: nothing is read on a quarter-second timer any more.
    const after = app.sent('license_state').length;
    app.run("nav({view:'start'})");
    assert.equal(app.run('st.awaitLic'), true, 'the second press waits again');
    for (let i = 0; i < 25; i++) await step(app);
    assert.equal(app.run('st.view'), 'activate', 'and it too ends at the Activate page');
    assert.ok(app.sent('license_state').length <= after + 19);
  }
});

test('an answer that comes during the wait is followed at once, and the wait ends with it', async () => {
  for (const [answer, proceeds] of [['active', true], ['locked', false]]) {
    const app = await open({ native: { license_state: 'checking' } });
    let went = 0; app.page.__went = () => { went++; };
    app.run("gate('Merge PDFs','pdf',()=>window.__went())");
    for (let i = 0; i < 6; i++) await step(app);
    assert.notEqual(app.run('st.view'), 'activate');
    app.answers.license_state = answer;
    await step(app); await app.settle();
    assert.equal(app.run('st.lic'), answer, 'the next quarter-second read finds it');
    assert.equal(went, proceeds ? 1 : 0);
    assert.equal(app.run('st.view') === 'activate', !proceeds);
    // Nothing is left behind to open the Activate page later.
    if (proceeds) { for (let i = 0; i < 25; i++) await step(app); assert.notEqual(app.run('st.view'), 'activate'); assert.equal(went, 1); }
  }
});

/* ── the notice slot is a polite live region, written only when what it says changes (legacy locked-app-ui "the markup
   carries the live region…" and "a poll that finds the same overdue strip does not rewrite the live region (UX-1)") ── */

test('the notice slot is a polite live region in the window’s markup, and starts hidden and empty', () => {
  const slot = fs.readFileSync(path.join(root, 'index.html'), 'utf8').match(/<div class="notice" id="notice"[^>]*><\/div>/)?.[0];
  assert.ok(slot, 'the notice slot exists, empty');
  assert.match(slot, /role="status"/);
  assert.match(slot, /aria-live="polite"/);
  assert.match(slot, /\shidden>/);
});

test('a re-read that finds the same notice writes nothing to the live region; a changed notice is written, and a hidden one is emptied', async () => {
  const OVERDUE = { ...ACTIVE_STATUS, check_overdue: true, offline_until_epoch: ACTIVE_STATUS.last_checked_epoch + 3 * 86400 };
  const app = await open({ state: 'active', native: { license_status: OVERDUE } });
  const slot = app.el('#notice');
  assert.equal(slot.hidden, false);
  assert.match(text(slot), /^Connect to the internet within 7 days\./);
  // Stand in for "count every write": what the slot holds is swapped for a marker a write would replace.
  const first = slot.innerHTML;
  const reRead = async () => { for (const l of app.listeners.window.focus || []) l.fn(); await app.settle(); };
  slot.__state.innerHTML = 'UNTOUCHED';
  const statusReads = app.sent('license_status').length;
  for (let poll = 0; poll < 3; poll++) await reRead();
  assert.ok(app.sent('license_status').length >= statusReads + 3, 'each re-read looked at the licence record again');
  assert.equal(slot.innerHTML, 'UNTOUCHED', 'three re-reads with the same strip write nothing, so a screen reader is not told again');
  assert.equal(slot.hidden, false);
  // The licence state notices go through the same rule.
  app.events['license-state-changed']({ payload: 'revoked' }); await app.settle();
  assert.match(text(slot), /^This license is no longer active\./);
  slot.__state.innerHTML = 'UNTOUCHED';
  app.run('notice()'); app.run('notice()');
  assert.equal(slot.innerHTML, 'UNTOUCHED');
  // A notice that goes is emptied, so the same words are announced again if they come back.
  app.answers.license_status = ACTIVE_STATUS;
  app.events['license-state-changed']({ payload: 'active' }); await app.settle();
  assert.equal(slot.hidden, true);
  assert.equal(slot.innerHTML, '', 'a hidden notice holds nothing');
  app.answers.license_status = OVERDUE;
  await reRead();
  assert.equal(slot.hidden, false);
  assert.equal(slot.innerHTML, first, 'the strip is written afresh when it returns');
});

test('the update and the service notices use the same rule: redrawing them without a change writes nothing', async () => {
  const app = await open({ state: 'active', routes: { '/api/communications/banner': { active: true, banner_type: 'info', message: 'Statement parsing is slower today.' } } });
  const slot = app.el('#notice');
  assert.equal(slot.hidden, false);
  assert.match(text(slot), /Statement parsing is slower today\./);
  slot.__state.innerHTML = 'UNTOUCHED';
  app.run('notice()'); app.run('notice()');
  assert.equal(slot.innerHTML, 'UNTOUCHED');
  assert.equal(slot.hidden, false);
});

/* ── typing in the purchase email clears its invalid mark (legacy license-activation-ui "an invalid email sets
   aria-invalid, and typing or the next submit clears it") ── */

test('an invalid purchase email is marked invalid, and typing in the field clears the mark at once; typing elsewhere does not', async () => {
  const app = await open({ state: 'locked', native: { license_activate: { device_slots_used: 1, device_slots_allowed: 1 } } });
  app.run('activate()');
  const email = app.el('#a-email'), key = app.el('#a-key');
  email.value = 'nope'; key.value = 'OK1.key.secret';
  const submit = async () => { app.run('doActivate()'); await app.tick(); };
  const type = el => { for (const l of app.listeners.document.input || []) l.fn({ type: 'input', target: el }); };
  await submit();
  assert.equal(email.getAttribute('aria-invalid'), 'true');
  assert.equal(app.el('#amsg').textContent, 'Enter the email you purchased with to continue.');
  type(key);
  assert.equal(email.getAttribute('aria-invalid'), 'true', 'typing the key leaves the email marked');
  type(email);
  assert.equal(email.getAttribute('aria-invalid'), null, 'the field is no longer announced as invalid while it is corrected');
  assert.equal(app.el('#amsg').textContent, 'Enter the email you purchased with to continue.', 'the message stays until the next submit');
  // Still wrong at the next submit: marked again. Right: sent, with no mark.
  await submit();
  assert.equal(email.getAttribute('aria-invalid'), 'true');
  assert.equal(app.sent('license_activate').length, 0);
  email.value = 'buyer@example.com'; type(email);
  await submit(); await app.settle();
  assert.equal(email.getAttribute('aria-invalid'), null);
  assert.equal(app.sent('license_activate').length, 1);
});

/* ── Check link in Shrink or convert media is held on a Mac without a key (legacy locked-app.spec "Open Media Toolkit …
   opens the activation modal, not the paid panel": nothing of the paid panel could be used) ── */

const MEDIA = { tools: [...CATALOGUE.tools, { id: 'media_toolkit', name: 'Media Toolkit', category: 'Images', desc: 'Shrink or convert' }] };
async function mediaLink(state) {
  const app = await open({ state, routes: { '/api/tools/search': MEDIA, '/api/media-import-previews': { importId: 'imp1', host: 'example.org', contentType: 'image/webp', sizeBytes: 2_000_000, expiresInSeconds: 300 } } });
  app.run("openTool('media_toolkit')"); await app.settle();
  assert.equal(app.run('st.spec.custom'), 'media-toolkit');
  const page = app.el('#v-tool');
  // The page's own handlers (fiWire): the address is typed, then Check link is pressed.
  page.oninput({ target: Object.assign(app.target('input[data-fiin="url"]', '#v-tool'), { value: 'https://example.org/photo.webp' }) });
  app.press = async () => { page.onclick({ target: app.target('a.link[data-fi="check"]', '#v-tool'), preventDefault() {} }); await app.settle(); };
  app.previews = () => app.requests.filter(p => p === '/api/media-import-previews').length;
  return app;
}

test('Check link in Shrink or convert media asks to activate on a Mac without a key, and the typed address is not sent', async () => {
  for (const state of ['locked', 'expired', 'revoked', 'removed']) {
    const app = await mediaLink(state);
    await app.press();
    assert.equal(app.run('st.view'), 'activate', `${state}: the Activate page opens`);
    assert.match(app.el('#v-activate').innerHTML, /opens as soon as you’re done\./);
    assert.equal(app.previews(), 0, `${state}: nothing was posted to the local API`);
    assert.equal(app.run('typeof st.pending.then'), 'function', 'the check is kept for after activation');
  }
  // While the state is unknown it is held too (fail closed): no page yet, and nothing sent.
  const checking = await mediaLink('locked');
  checking.run("setLic('checking',true)");
  await checking.press();
  assert.notEqual(checking.run('st.view'), 'activate');
  assert.equal(checking.run('st.awaitLic'), true);
  assert.equal(checking.previews(), 0);
});

test('on an activated Mac Check link posts the address once, as before', async () => {
  const app = await mediaLink('active');
  await app.press();
  assert.notEqual(app.run('st.view'), 'activate');
  assert.equal(app.previews(), 1);
});

/* ── while the licence is still being checked a paid tool is held but not yet marked (legacy locked-app.spec "checking:
   neutral banner and badge, no Locked chips yet, then the result replaces them") ── */

test('while the licence is being checked a paid tool carries no lock mark, yet stays held; the marks come with the answer', async () => {
  let say; const held = new Promise(resolve => { say = resolve; });
  const app = await open({ native: { license_state: () => held } });
  assert.equal(app.run('st.lic'), 'checking');
  // Held: nothing paid can start while the state is unknown.
  assert.equal(app.run('canRun(BYID.pdf_merge)'), false);
  assert.equal(app.run("gate('Merge PDFs','pdf')"), false);
  // Not marked: a paying user is not told at every launch that their tools need a key.
  assert.equal(app.run('needsKey(BYID.pdf_merge)'), false);
  assert.equal(app.run('nlLock(BYID.pdf_merge)'), '', 'no lock on the tile');
  assert.equal(app.run('lockLine(BYID.pdf_merge)'), '', 'no lock line on the tool page');
  app.run("openTool('pdf_merge')"); await app.settle();
  assert.doesNotMatch(app.el('#v-tool').innerHTML, /part of the full version/);
  assert.doesNotMatch(text(app.el('#status')), /Activate to|Part of the full version/);
  assert.equal(app.run('needsKey(BYID.loan_emi)'), false);
  // The answer is that this Mac has no licence: now the marks show.
  say('locked'); await app.settle();
  assert.equal(app.run('st.lic'), 'locked');
  assert.equal(app.run('needsKey(BYID.pdf_merge)'), true);
  assert.match(app.run('nlLock(BYID.pdf_merge)'), /aria-label="Needs a key"/);
  assert.match(app.run('lockLine(BYID.pdf_merge)'), /is part of the full version\./);
  assert.match(app.el('#v-tool').innerHTML, /is part of the full version\./, 'the open tool page is redrawn with its lock line');
  assert.match(text(app.el('#status')), /^Activate to /);
  assert.equal(app.run('nlLock(BYID.loan_emi)'), '', 'a free tool is never marked');
});

test('the marks follow the state: shown when locked, expired, revoked or removed; not while checking or activated', async () => {
  for (const [state, marked] of Object.entries({ checking: false, active: false, locked: true, expired: true, revoked: true, removed: true })) {
    const app = await open({ state: 'locked' });
    app.run(`setLic('${state}',true)`);
    assert.equal(app.run('needsKey(BYID.pdf_merge)'), marked, state);
    assert.equal(app.run('lockLine(BYID.pdf_merge)') !== '', marked, `${state}: lock line`);
    assert.equal(app.run('canRun(BYID.pdf_merge)'), state === 'active', `${state}: only an activated Mac may run it`);
  }
});

/* ── the License page offers Buy now only to a Mac the app knows has no licence (legacy licensing-screen.spec "an
   activated app shows no Buy entries") ── */

test('the License page shows no Buy now to an activated Mac or while the licence is being checked, and follows the state while open', async () => {
  const buttons = html => (html.match(/<button\b/g) || []).length;
  const BUY = /<button class="btn primary" data-act="buy">Buy now ↗<\/button>/;
  const app = await open({ state: 'active' });
  app.run("nav({view:'unlock'})");
  const page = () => app.el('#v-unlock').innerHTML;
  assert.match(page(), /<h1>Your OfficeKit license<\/h1>/);
  assert.doesNotMatch(page(), /data-act="buy"|Buy now/, 'an activated Mac is not asked to buy');
  assert.match(page(), /<button class="btn primary" data-act="activate">Activate a license key<\/button>/, 'the one button left is the filled one');
  assert.ok(buttons(page()) <= 3);
  // The licence is revoked while the page is open: Buy now is offered, with no reload. Activated again: it goes.
  app.events['license-state-changed']({ payload: 'revoked' }); await app.settle();
  assert.match(page(), BUY);
  assert.match(page(), /<button class="btn" data-act="activate">Activate a license key<\/button>/);
  assert.ok(buttons(page()) <= 3);
  app.events['license-state-changed']({ payload: 'active' }); await app.settle();
  assert.doesNotMatch(page(), /data-act="buy"/);
  // Still being checked: no price yet.
  const checking = await open({ native: { license_state: () => new Promise(() => {}) } });
  checking.run("nav({view:'unlock'})");
  assert.equal(checking.run('st.lic'), 'checking');
  assert.doesNotMatch(checking.el('#v-unlock').innerHTML, /data-act="buy"|Buy now/);
  // A Mac known to have no licence keeps the page as it was.
  for (const state of ['locked', 'expired', 'revoked', 'removed']) {
    const locked = await open({ state });
    locked.run("nav({view:'unlock'})");
    assert.match(locked.el('#v-unlock').innerHTML, BUY, state);
  }
});
