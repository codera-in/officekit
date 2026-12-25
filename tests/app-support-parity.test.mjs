import assert from 'node:assert/strict';
import test from 'node:test';
import { buildBundle, startParityPage } from './helpers/parity-page.mjs';

// Help & feedback, the closed-unexpectedly notice, "This operation didn't finish", Report bug and the tour in the
// redesigned window, as the 1.0.190 page's tests held them (legacy support-send-report-ui, crash-notice-ui,
// crash-report-ui, error-bug-report-cta-ui, app-tour-ui). The whole bundle is started on a stand-in page with a shell
// the test answers (tests/helpers/parity-page.mjs): what is checked is what ui/wire/help.js sends and says.
const js = await buildBundle();
const EVIL = '<img src=x onerror=alert(1)>"><script>alert(2)</script>';
const refuse = why => ({ __throw: why });
const wordsOf = html => String(html || '').replace(/<[^>]*>/g, ' ').replace(/&amp;/g, '&').replace(/\s+/g, ' ').trim();
const buttons = html => (html.match(/<button\b/g) || []).length;
const plain = v => JSON.parse(JSON.stringify(v));
const CRASH = { version: '1.1.2', macos: '15.2', closedAtMs: Date.UTC(2026, 11, 20, 9, 30), restartEnabled: false };

// A first launch plays the intro over the window; `intro: 'playing'` leaves it up, otherwise it is finished first.
async function open({ state = 'active', native = {}, shell = true, routes = {}, intro = 'done' } = {}) {
  const answers = { license_state: state, ...native };
  const invoke = async (cmd, args) => {
    const a = typeof answers[cmd] === 'function' ? await answers[cmd](args) : answers[cmd];
    if (a && a.__throw !== undefined) throw a.__throw;
    return a === undefined ? null : a;
  };
  const app = startParityPage(js, { invoke: shell ? invoke : null, routes: { '/api/release': { profile: 'development', tool_ids: [] }, '/api/tools/search': { tools: [] }, '/api/system/check-update': { status: 'ok', update_available: false, current_version: '1.1.2' }, ...routes } });
  assert.deepEqual(app.thrown, []);
  app.answers = answers;
  app.settle = async () => { for (let i = 0; i < 3; i++) { app.runTimers(0); await app.tick(); } };
  app.sent = cmd => app.calls.filter(c => c.cmd === cmd);
  app.sheet = () => app.el('#sheet').innerHTML || '';
  app.says = () => wordsOf(app.sheet());
  app.fill = fields => { for (const [id, value] of Object.entries(fields)) app.el(`#${id}`)[typeof value === 'boolean' ? 'checked' : 'value'] = value; };
  app.send = async () => { app.click('button[data-ok-fbsend]', '#sheet'); await app.settle(); };
  app.change = target => { for (const l of app.listeners.document.change || []) l.fn({ target: Object.assign(target, { closest: () => null, matches: () => false, dataset: {} }) }); };
  await app.settle();
  if (intro === 'done') { app.run('window.OfficeKitIntroHost&&window.OfficeKitIntroHost.done()'); await app.settle(); }
  return app;
}
const seen = [];
const look = app => { const html = app.sheet(); seen.push(html); return html; };

/* ── Help & feedback ── */

test('the dialog sends reports, says what is sent, and offers no local drafts', async () => {
  const app = await open();
  app.run('reportDialog()'); await app.settle();
  const html = look(app);
  assert.match(html, /<h2>Help &amp; feedback<\/h2><p class="sub">Send a report to OfficeKit support\. We tell you here when a fix ships\.<\/p>/);
  assert.match(html, /<summary>See exactly what is sent<\/summary><p>Your title and text, your email if you enter one, the OfficeKit version, the macOS version, your Mac model and an anonymous install id \(and a hash of this Mac’s activation id\)\. Never your files, file names or paths\. Nothing is attached\.<\/p>/);
  assert.match(html, /id="fb-send" data-ok-fbsend>Send report<\/button>/);
  assert.doesNotMatch(html, /draft|Save locally|Export/i);
  assert.match(html, /id="fb-title" maxlength="160"/);
  assert.match(html, /id="fb-desc" class="ta" rows="4" maxlength="8000"/);
  assert.match(html, /id="fb-email" type="email"[^>]*maxlength="254"/);
  assert.equal(buttons(html.replace(/<div class="ttabs"[\s\S]*?<\/div>/, '')), 2, 'Cancel and Send report; the two tabs are not counted');
  // Without a licence the activation hash is not mentioned (nothing to hash).
  const locked = await open({ state: 'locked' });
  locked.run('reportDialog()'); await locked.settle();
  assert.doesNotMatch(locked.sheet(), /activation id/);
});

test('a report is sent through the shell with only what was typed', async () => {
  const app = await open({ native: { support_ticket_submit: 'OK-4F7M2', support_ticket_list: [] } });
  app.run('reportDialog()'); await app.settle();
  app.fill({ 'fb-type': 'Request a feature', 'fb-title': '  Add CAGR  ', 'fb-desc': ' A calculator for growth rates. ', 'fb-email': '' });
  await app.send();
  assert.deepEqual(plain(app.sent('support_ticket_submit').map(c => c.args)), [{ draft: { kind: 'feature', title: 'Add CAGR', description: 'A calculator for growth rates.', publicationConsent: false } }]);
  assert.equal(app.el('#fb-msg').textContent, 'Sent. Your reference is OK-4F7M2. We will tell you in the app when a fix ships.');
  assert.equal(app.el('#fb-title').value, '', 'the form is cleared');
  assert.equal(app.el('#fb-desc').value, '');
  assert.equal(app.sent('support_ticket_list').length, 2, 'My reports is read on open and again after a send');
  // With an email the draft carries it and the message says so.
  app.fill({ 'fb-type': 'Report a bug', 'fb-title': 'Stalls', 'fb-desc': 'At 90%.', 'fb-email': 'me@example.com' });
  await app.send();
  assert.deepEqual(plain(app.sent('support_ticket_submit')[1].args), { draft: { kind: 'bug', title: 'Stalls', description: 'At 90%.', email: 'me@example.com', publicationConsent: false } });
  assert.match(app.el('#fb-msg').textContent, /when a fix ships and email you\.$/);
});

test('a testimonial carries its display name and its own permission, and needs a name before it may be published', async () => {
  const app = await open({ native: { support_ticket_submit: 'OK-1' } });
  app.run('reportDialog()'); await app.settle();
  assert.match(app.sheet(), /OfficeKit may publish this testimonial with my display name\. This permission is separate from sending the report\./);
  app.fill({ 'fb-type': 'Leave a testimonial', 'fb-title': 'Love it', 'fb-desc': 'Saves me an hour a week.', 'fb-name': '', 'fb-ok': true });
  await app.send();
  assert.equal(app.el('#fb-msg').textContent, 'Add a display name before allowing publication.');
  assert.deepEqual(app.sent('support_ticket_submit'), []);
  app.fill({ 'fb-name': 'Asha R.' });
  await app.send();
  assert.deepEqual(plain(app.sent('support_ticket_submit')[0].args), { draft: { kind: 'testimonial', title: 'Love it', description: 'Saves me an hour a week.', displayName: 'Asha R.', publicationConsent: true } });
  // Permission not given: the name still goes, consent is false. A bug never carries consent.
  app.fill({ 'fb-type': 'Leave a testimonial', 'fb-title': 'Love it', 'fb-desc': 'Still.', 'fb-name': 'Asha R.', 'fb-ok': false });
  await app.send();
  assert.equal(app.sent('support_ticket_submit')[1].args.draft.publicationConsent, false);
  app.fill({ 'fb-type': 'Report a bug', 'fb-title': 'Bug', 'fb-desc': 'Bad.', 'fb-name': 'Asha R.', 'fb-ok': true });
  await app.send();
  assert.deepEqual(plain(app.sent('support_ticket_submit')[2].args), { draft: { kind: 'bug', title: 'Bug', description: 'Bad.', publicationConsent: false } });
});

test('a send that fails keeps the text and turns the button into Try again', async () => {
  const why = 'Could not reach OfficeKit support. Nothing was sent and your text is kept here. Try again when you are online.';
  const app = await open({ native: { support_ticket_submit: refuse(why) } });
  app.run('reportDialog()'); await app.settle();
  app.fill({ 'fb-type': 'Report a bug', 'fb-title': 'Stalls', 'fb-desc': 'At 90%.' });
  await app.send();
  assert.equal(app.el('#fb-msg').textContent, why);
  assert.match(app.el('#fb-msg').className, /\berr\b/);
  assert.equal(app.el('#fb-send').textContent, 'Try again');
  assert.equal(app.el('#fb-send').disabled, false);
  assert.equal(app.el('#fb-title').value, 'Stalls');
  assert.equal(app.el('#fb-desc').value, 'At 90%.');
  app.answers.support_ticket_submit = 'OK-2';
  await app.send();
  assert.equal(app.el('#fb-send').textContent, 'Send report');
  assert.match(app.el('#fb-msg').textContent, /^Sent\. Your reference is OK-2\./);
});

test('missing text and a page with no desktop shell are refused before anything is sent', async () => {
  const app = await open({ native: { support_ticket_submit: 'OK-3' } });
  app.run('reportDialog()'); await app.settle();
  for (const fields of [{ 'fb-title': '', 'fb-desc': 'text' }, { 'fb-title': 'title', 'fb-desc': '   ' }]) {
    app.fill({ 'fb-type': 'Report a bug', ...fields });
    await app.send();
    assert.equal(app.el('#fb-msg').textContent, 'Add a short title and describe your feedback before sending.');
  }
  assert.deepEqual(app.sent('support_ticket_submit'), []);
  assert.deepEqual(app.focused.slice(-2), ['#fb-title', '#fb-desc'], 'the empty field is focused');
  const web = await open({ shell: false });
  web.run('reportDialog()'); await web.settle();
  web.fill({ 'fb-type': 'Report a bug', 'fb-title': 'title', 'fb-desc': 'text' });
  await web.send();
  assert.equal(web.el('#fb-msg').textContent, 'Sending reports is available in the OfficeKit desktop app.');
});

test('a fix is announced at launch with its version', async () => {
  const one = await open({ native: { support_ticket_updates: [{ ticketId: 'OK-4F7M2', fixedIn: '1.0.189' }] } });
  assert.equal(one.el('#toastt').textContent, 'Your report OK-4F7M2 is fixed in OfficeKit 1.0.189.');
  const three = await open({ native: { support_ticket_updates: [{ ticketId: 'OK-A', fixedIn: '1.1.0' }, { ticketId: 'OK-B', fixedIn: '1.1.0' }, { ticketId: 'OK-C', fixedIn: '1.1.0' }] } });
  assert.equal(three.el('#toastt').textContent, 'Your report OK-A is fixed in OfficeKit 1.1.0 (and 2 more).');
  for (const answer of [[], null, refuse('offline')]) {
    const none = await open({ native: { support_ticket_updates: answer } });
    assert.equal(none.el('#toastt').textContent, '');
  }
});

test('My reports is a tab of the dialog, loads on open, and writes a hostile title as text', async () => {
  const reports = [{ ticketId: 'OK-4F7M2', kind: 'bug', title: `Stalls ${EVIL}`, status: 'fixed', fixedIn: `1.0.189${EVIL}`, sentAt: 1_796_000_000, removeAfter: 1_797_000_000 }, { ticketId: 'OK-OLD', title: '', status: 'received' }, 'junk', null];
  const app = await open({ native: { support_ticket_list: reports } });
  app.run('reportDialog()'); await app.settle();
  assert.equal(app.sent('support_ticket_list').length, 1, 'loaded when the dialog opens, with no button for it');
  assert.match(app.sheet(), /<button role="tab" aria-selected="true" data-ok-fbtab="new">New report<\/button><button role="tab" aria-selected="false" data-ok-fbtab="mine">My reports/);
  app.click('button[data-ok-fbtab="mine"]', '#sheet'); await app.settle();
  const list = app.el('#sheet .ok-none, #sheet .rlist, #sheet [data-ok-fbmine]').innerHTML;
  assert.doesNotMatch(list, /<img|<script/i);
  assert.match(list, /<b>Stalls &lt;img src=x onerror=alert\(1\)&gt;/);
  assert.match(list, /<span class="chip-ok">Fixed in 1\.0\.189&lt;img/);
  assert.match(list, /Bug · sent [^<]*2026 · OK-4F7M2 · leaves this list on /);
  assert.match(list, /<b>Report OK-OLD<span class="faint ok-fbm">Sent before this list existed · OK-OLD<\/span><\/b><span class="chip-n">Received<\/span>/);
  assert.equal((list.match(/class="li"/g) || []).length, 2, 'entries that are not reports are left out');
  assert.equal(buttons(look(app).replace(/<div class="ttabs"[\s\S]*?<\/div>/, '')), 1);
});

test('My reports says it is checking, says why it cannot load, and says when there are none', async () => {
  let deliver;
  const app = await open({ native: { support_ticket_list: () => new Promise(resolve => { deliver = resolve; }) } });
  app.run('reportDialog({tab:"mine"})'); await app.settle();
  const slot = () => app.el('#sheet .ok-none, #sheet .rlist, #sheet [data-ok-fbmine]');
  assert.equal(wordsOf(slot().innerHTML), 'Checking the status of your reports…');
  assert.match(slot().innerHTML, /role="status"/);
  deliver([]); await app.settle();
  assert.match(wordsOf(slot().innerHTML), /^No reports yet Reports you send from this Mac appear here with their status\./);
  const failing = await open({ native: { support_ticket_list: refuse(`The list is damaged ${EVIL}`) } });
  failing.run('reportDialog({tab:"mine"})'); await failing.settle();
  const said = failing.el('#sheet .ok-none, #sheet .rlist, #sheet [data-ok-fbmine]').innerHTML;
  assert.match(said, /The list is damaged &lt;img/);
  assert.doesNotMatch(said, /<img|<script/i);
  const web = await open({ shell: false });
  web.run('reportDialog({tab:"mine"})'); await web.settle();
  assert.equal(wordsOf(web.el('#sheet .ok-none, #sheet .rlist, #sheet [data-ok-fbmine]').innerHTML), 'Your reports are listed in the OfficeKit desktop app.');
});

/* ── OfficeKit closed unexpectedly ── */

test('no notice when the last run ended normally, when the shell cannot say, or with no desktop shell', async () => {
  for (const options of [{ native: { crash_notice_pending: null } }, { native: { crash_notice_pending: refuse('offline') } }, { native: { crash_notice_pending: 'yes' } }, { shell: false }]) {
    const app = await open(options);
    assert.doesNotMatch(app.sheet(), /data-ok-crash/);
    assert.equal(await app.run('window.OfficeKitCrashCheck'), false);
  }
});

test('a crash opens the notice with the facts, what is sent, and the restart switch when it is off', async () => {
  const app = await open({ native: { crash_notice_pending: CRASH } });
  const html = look(app);
  const when = `${new Date(CRASH.closedAtMs).toLocaleDateString(undefined, { day: 'numeric', month: 'short' })}, ${new Date(CRASH.closedAtMs).toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' })}`;
  assert.match(app.says(), new RegExp(`^OfficeKit closed unexpectedly It quit on ${when.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\. Your files were not changed\\. OfficeKit 1\\.1\\.2 macOS 15\\.2 Closed `));
  assert.match(html, /<summary>See exactly what is sent<\/summary><p>Only the lines above and the title “OfficeKit closed unexpectedly”\. Never your files, file names or text\./);
  assert.match(html, /<input type="checkbox" id="ok-crrestart"> Reopen OfficeKit automatically after a crash/);
  assert.match(html, /<button class="btn" data-ok-crlater>Not now<\/button><button class="btn primary" data-ok-crsend >Send report<\/button>/);
  assert.equal(buttons(html), 2);
  assert.equal(await app.run('window.OfficeKitCrashCheck'), true);
});

test('the notice waits for the first-open intro and then shows over Home', async () => {
  const app = await open({ native: { crash_notice_pending: CRASH }, intro: 'playing' });
  assert.equal(app.sent('crash_notice_pending').length, 1, 'asked at launch');
  assert.doesNotMatch(app.sheet(), /data-ok-crash/);
  app.run('window.OfficeKitIntroHost.done()'); await app.settle();
  assert.match(app.sheet(), /data-ok-crash/);
});

test('with the restart switch already on the checkbox is left out and the text says it reopened', async () => {
  const app = await open({ native: { crash_notice_pending: { ...CRASH, restartEnabled: true } } });
  assert.doesNotMatch(app.sheet(), /ok-crrestart/);
  assert.match(app.says(), /and reopened by itself\. Your files were not changed\./);
});

test('a notice without a time, or with hostile facts, still reads cleanly', async () => {
  const app = await open({ native: { crash_notice_pending: { version: `1.1.2${EVIL}`, macos: '', closedAtMs: 'soon', restartEnabled: false } } });
  assert.match(app.says(), /^OfficeKit closed unexpectedly It quit\. Your files were not changed\. OfficeKit 1\.1\.2/);
  assert.doesNotMatch(app.sheet(), /<dt>(macOS|Closed)<\/dt>/, 'a fact with no value is left out');
  assert.doesNotMatch(app.sheet(), /<img|<script/i);
});

test('Send report files one bug with only the version, macOS and time, then offers Done', async () => {
  const app = await open({ native: { crash_notice_pending: CRASH, support_ticket_submit: 'OK-9Z' } });
  app.click('button[data-ok-crsend]', '#sheet'); await app.settle();
  const drafts = plain(app.sent('support_ticket_submit').map(c => c.args));
  assert.equal(drafts.length, 1);
  assert.deepEqual(Object.keys(drafts[0]), ['draft']);
  assert.deepEqual(Object.keys(drafts[0].draft).sort(), ['description', 'kind', 'publicationConsent', 'title']);
  assert.equal(drafts[0].draft.kind, 'bug');
  assert.equal(drafts[0].draft.title, 'OfficeKit closed unexpectedly');
  assert.equal(drafts[0].draft.publicationConsent, false);
  assert.match(drafts[0].draft.description, /^OfficeKit 1\.1\.2 closed unexpectedly on [^\n]+\.\nmacOS 15\.2\.\nSent from the closed-unexpectedly notice\.$/);
  assert.equal(app.sent('crash_notice_dismiss').length, 1, 'marked as dealt with only after it was sent');
  assert.equal(app.says(), 'Thank you. Report sent Your reference is OK-9Z. We tell you here when a fix ships. Done');
  assert.equal(buttons(look(app)), 1);
});

test('while sending, the bar shows and Send reads Sending… and cannot be pressed twice', async () => {
  let deliver;
  const app = await open({ native: { crash_notice_pending: CRASH, support_ticket_submit: () => new Promise(resolve => { deliver = resolve; }) } });
  app.click('button[data-ok-crsend]', '#sheet'); await app.settle();
  assert.match(app.sheet(), /<div class="prog"><i class="ok-ind"><\/i><\/div><p class="amsg" id="ok-crmsg" role="status">Sending your report…<\/p>/);
  assert.match(look(app), /data-ok-crsend disabled>Sending…<\/button>/);
  app.click('button[data-ok-crsend]', '#sheet'); await app.settle();
  assert.equal(app.sent('support_ticket_submit').length, 1);
  deliver('OK-7'); await app.settle();
  assert.match(app.says(), /^Thank you\. Report sent/);
  assert.doesNotMatch(app.sheet(), /class="prog"|Sending…/);
});

test('a send that fails keeps the notice open with the reason and Try again; nothing is marked sent', async () => {
  const app = await open({ native: { crash_notice_pending: CRASH, support_ticket_submit: refuse('Too many reports from this Mac today. Try again tomorrow.') } });
  app.click('button[data-ok-crsend]', '#sheet'); await app.settle();
  assert.match(app.sheet(), /<p class="amsg err" id="ok-crmsg" role="status">Too many reports from this Mac today\. Try again tomorrow\.<\/p>/);
  assert.match(look(app), /data-ok-crsend >Try again<\/button>/);
  assert.match(app.says(), /^OfficeKit closed unexpectedly/);
  assert.deepEqual(app.sent('crash_notice_dismiss'), []);
  assert.equal(app.sent('support_ticket_submit').length, 1, 'no second try for a refusal that is not about the network');
});

test('an offline send is tried once more by itself after three seconds, and succeeds', async () => {
  let tries = 0;
  const app = await open({ native: { crash_notice_pending: CRASH, support_ticket_submit: () => (++tries === 1 ? refuse('Could not reach OfficeKit support.') : 'OK-R') } });
  app.click('button[data-ok-crsend]', '#sheet'); await app.settle();
  assert.equal(tries, 1);
  assert.match(app.sheet(), /Sending…/);
  assert.ok(app.timers.some(t => t.ms === 3000 && t.fn), 'the second try waits three seconds');
  app.runTimers(3000); await app.settle();
  assert.equal(tries, 2);
  assert.match(app.says(), /^Thank you\. Report sent Your reference is OK-R\./);
});

test('an offline send that fails twice keeps the notice open with the reason and Try again', async () => {
  const app = await open({ native: { crash_notice_pending: CRASH, support_ticket_submit: refuse('Could not reach OfficeKit support. Nothing was sent.') } });
  app.click('button[data-ok-crsend]', '#sheet'); await app.settle();
  app.runTimers(3000); await app.settle();
  assert.equal(app.sent('support_ticket_submit').length, 2);
  assert.match(app.sheet(), /<p class="amsg err" id="ok-crmsg" role="status">Could not reach OfficeKit support\. Nothing was sent\.<\/p>/);
  assert.match(app.sheet(), /data-ok-crsend >Try again<\/button>/);
  assert.deepEqual(app.sent('crash_notice_dismiss'), []);
});

test('Not now closes the notice and tells the shell not to ask again', async () => {
  const app = await open({ native: { crash_notice_pending: CRASH } });
  app.click('button[data-ok-crlater]', '#sheet'); await app.settle();
  assert.equal(app.el('#sheet').classList.contains('on'), false);
  assert.equal(app.sent('crash_notice_dismiss').length, 1);
  assert.deepEqual(app.sent('support_ticket_submit'), []);
});

test('the restart checkbox turns the setting on, and undoes itself when the shell refuses', async () => {
  const app = await open({ native: { crash_notice_pending: CRASH } });
  const box = { id: 'ok-crrestart', checked: true };
  app.change(box); await app.settle();
  assert.deepEqual(plain(app.sent('crash_restart_set').map(c => c.args)), [{ enabled: true }]);
  assert.equal(box.checked, true);
  app.answers.crash_restart_set = refuse('Could not change that setting.');
  const again = { id: 'ok-crrestart', checked: true };
  app.change(again); await app.settle();
  assert.equal(again.checked, false, 'the tick is taken back');
  assert.equal(app.el('#ok-crmsg').textContent, 'Could not change that setting.');
  assert.match(app.el('#ok-crmsg').className, /\berr\b/);
});

/* ── This operation didn't finish, and Report bug ── */

test('the failure sheet offers one copy path, keeps the technical details folded, and writes both as text', async () => {
  const app = await open();
  app.run(`window.OfficeKitOpError(${JSON.stringify(`Extraction stopped ${EVIL}`)}, ${JSON.stringify(`Traceback ${EVIL}`)})`); await app.settle();
  const html = look(app);
  assert.match(app.says(), /^This operation didn’t finish Review the error details and choose whether to copy them\. Error summary Extraction stopped /);
  assert.match(html, /<details class="ok-what"><summary>Technical details<\/summary><pre class="mono ok-pre">Traceback &lt;img/);
  assert.doesNotMatch(html, /<details[^>]*\bopen\b/);
  assert.doesNotMatch(html, /<img|<script/i);
  assert.match(html, /Your diagnostic details stay on this Mac unless you choose to copy them into a report\./);
  assert.equal((html.match(/data-ok-copydiag/g) || []).length, 1);
  assert.equal(buttons(html), 3);
  // With nothing given the sheet still says something.
  app.run('window.OfficeKitOpError()'); await app.settle();
  assert.match(app.says(), /Error summary An unexpected internal error occurred\. Technical details No raw stack trace captured\./);
});

test('Copy diagnostic details copies the summary and the trace and says nothing was sent', async () => {
  const app = await open();
  app.run('window.OfficeKitOpError("Export failed", "line 1\\nline 2")'); await app.settle();
  app.click('button[data-ok-copydiag]', '#sheet'); await app.settle();
  assert.deepEqual(plain(app.sent('result_copy_text').map(c => c.args)), [{ text: 'OfficeKit diagnostic report\nError: Export failed\nTechnical details:\nline 1\nline 2' }]);
  assert.equal(app.el('#ok-cmsg').textContent, 'Copied to clipboard. No report was sent.');
  assert.deepEqual(app.sent('support_ticket_submit'), []);
});

test('a refused clipboard is said in words and the details stay for copying by hand', async () => {
  const app = await open({ native: { result_copy_text: refuse('denied') } });
  app.run('window.OfficeKitOpError("Export failed", "trace")'); await app.settle();
  app.click('button[data-ok-copydiag]', '#sheet'); await app.settle();
  assert.equal(app.el('#ok-cmsg').textContent, 'Clipboard unavailable. Select the technical details above and copy them manually.');
  assert.match(app.el('#ok-cmsg').className, /\berr\b/);
  assert.match(app.sheet(), /<pre class="mono ok-pre">trace<\/pre>/);
});

test('Report bug on the failure sheet opens Help & feedback filled in with the summary and the trace; nothing is sent', async () => {
  const app = await open({ native: { support_ticket_submit: 'OK-1' } });
  app.run('window.OfficeKitOpError("Export failed", "trace line")'); await app.settle();
  const ctx = (app.sheet().match(/data-ok-bug="crash_modal" data-ctx="([^"]*)"/) || [])[1];
  assert.equal(ctx, 'Export failed\n\nTechnical details:\ntrace line');
  const target = app.target('button[data-ok-bug="crash_modal"]', '#sheet'); target.dataset.ctx = ctx;
  // The click, with the text the button carries (the stand-in's click reads attributes from the selector alone).
  for (const l of app.listeners.document.click.filter(x => !x.capture)) l.fn({ target, preventDefault() {}, stopPropagation() {} });
  await app.settle();
  const html = app.sheet();
  assert.match(html, /<h2>Help &amp; feedback<\/h2>/);
  assert.match(html, /<option selected>Report a bug<\/option>/);
  assert.match(html, /id="fb-title"[^>]*value="This operation didn’t finish"/);
  assert.match(html, /<textarea id="fb-desc"[^>]*>What happened:\nExport failed\n\nTechnical details:\ntrace line\n/);
  assert.deepEqual(app.sent('support_ticket_submit'), []);
});

test('an error toast carries Report bug for nine seconds; a licence refusal is never a toast', async () => {
  const app = await open();
  app.run(`window.OfficeKitToastError(${JSON.stringify(`The export failed ${EVIL}`)})`); await app.settle();
  const toast = app.el('#toastt').innerHTML;
  assert.match(toast, /^The export failed &lt;img[\s\S]* <a class="link ok-rb"[^>]*data-ok-bug="toast" data-ctx="The export failed &lt;img src=x onerror=alert\(1\)&gt;&quot;&gt;&lt;script&gt;alert\(2\)&lt;\/script&gt;">Report bug<\/a>$/);
  assert.doesNotMatch(toast, /<img|<script/i);
  assert.ok(app.timers.some(t => t.ms === 9000 && t.fn), 'the toast stays nine seconds');
  for (const quiet of ['license_required', 'Request failed: LICENSE_REQUIRED', '', '   ']) {
    const other = await open();
    other.run(`window.OfficeKitToastError(${JSON.stringify(quiet)})`); await other.settle();
    assert.equal(other.el('#toastt').textContent, '', JSON.stringify(quiet));
  }
});

test('an ordinary toast (ready, preparing, copied) carries no Report bug', async () => {
  const app = await open();
  for (const text of ['Copied', 'Preparing the speech model…', 'Ready']) {
    app.run(`toast(${JSON.stringify(text)})`);
    assert.equal(app.el('#toastt').innerHTML, text);
  }
});

/* ── the tour ── */

test('the tour has seven steps, each written as text, and ends on Get Started', async () => {
  const app = await open();
  app.run('tour()'); await app.settle();
  const badges = [];
  for (let i = 0; i < 7; i++) {
    const tip = app.el('#tourtip').innerHTML;
    badges.push((tip.match(/<span class="faint">([^<]*)<\/span>/) || [])[1]);
    assert.match(tip, i === 6 ? /data-ok-tour="next">Get Started</ : /data-ok-tour="next">Next</);
    assert.match(tip, /<a class="ok-tx" data-ok-tour="x" aria-label="Close tour">/);
    assert.equal(buttons(tip), 0, 'the card has links and one checkbox, no buttons');
    assert.equal(app.run('TR.on'), true);
    app.click('a[data-ok-tour="next"]', '#tourtip'); await app.settle();
  }
  assert.deepEqual(badges, ['Your files', 'Search', 'Voice', 'Clipboard', 'Windows', 'Storage', 'Activity'].map((name, i) => `Step ${i + 1} of 7 · ${name}`));
  assert.equal(app.run('TR.on'), false, 'Get Started ends it');
  assert.equal(app.stored.get(app.run('OfficeKitTourCode.KEYS.seen')), 'true', 'and it is remembered as seen');
});

test('the tour on a Mac without a licence shows every step and never opens the Activate page', async () => {
  const app = await open({ state: 'locked' });
  app.run('tour()'); await app.settle();
  for (let i = 0; i < 7; i++) {
    assert.match(app.el('#tourtip').innerHTML, new RegExp(`Step ${i + 1} of 7`));
    assert.notEqual(app.run('st.view'), 'activate');
    app.click('a[data-ok-tour="next"]', '#tourtip'); await app.settle();
  }
  assert.notEqual(app.run('st.view'), 'activate');
  assert.equal(app.run('TR.on'), false);
});

test('no support screen shows more than three buttons', () => {
  assert.ok(seen.length >= 7, `${seen.length} screens seen`);
  for (const html of seen) assert.ok(buttons(html.replace(/<div class="ttabs"[\s\S]*?<\/div>/, '')) <= 3, `${buttons(html)} buttons: ${html.slice(0, 80)}`);
});
