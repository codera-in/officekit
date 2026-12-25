import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';
import { buildBundle, startParityPage } from './helpers/parity-page.mjs';

// Updates in the redesigned window, as the 1.0.190 page's tests held them (legacy update-dialog-ui, update-install-app
// and the window half of release-feed-app). The whole bundle is started on a stand-in page with a shell and an API the
// test answers (tests/helpers/parity-page.mjs), so what is checked is what ui/wire/help.js and ui/wire/native.js
// decide, send and say. The native half is tests/update-install-app.test.mjs; the feed module itself is
// tests/release-feed-app.test.mjs.
const js = await buildBundle();
const VERSION = (fs.readFileSync(new URL('../index.html', import.meta.url), 'utf8').match(/name="officekit-version" content="([^"]+)"/) || [])[1];
const NEXT = '9.9.9';
const SHA = 'a'.repeat(64);
const OFFER = { status: 'ok', update_available: true, current_version: VERSION, latest_version: NEXT, download_url: `https://downloads.officekit.app/OfficeKit-${NEXT}.dmg`,
  download_sha256: SHA, download_size: 48_000_000, release_notes: '## New\n- Faster previews\n\n## Fixed\n- A crash on quit' };
const CURRENT = { status: 'ok', update_available: false, current_version: VERSION };
const EVIL = '<img src=x onerror=alert(1)>"><script>alert(2)</script>';
const refuse = why => ({ __throw: why });
const feedText = entries => JSON.stringify({ schema: 1, versions: entries.map(([version, lines]) => ({ version, date: '2026-12-01', new: lines, improved: [], fixed: [] })) });
// What a sheet says: its markup with each tag read as a gap.
const wordsOf = html => String(html || '').replace(/<[^>]*>/g, ' ').replace(/&amp;/g, '&').replace(/\s+/g, ' ').trim();

async function open({ state = 'active', native = {}, update = OFFER, release = { profile: 'development', tool_ids: [] }, shell = true, routes = {} } = {}) {
  const answers = { license_state: state, update_download_status: { state: 'idle' }, ...native };
  const invoke = async (cmd, args) => {
    const a = typeof answers[cmd] === 'function' ? await answers[cmd](args) : answers[cmd];
    if (a && a.__throw !== undefined) throw a.__throw;
    return a === undefined ? null : a;
  };
  const app = startParityPage(js, { invoke: shell ? invoke : null, routes: { '/api/release': release, '/api/tools/search': { tools: [] }, '/api/system/check-update': update, ...routes } });
  assert.deepEqual(app.thrown, []);
  app.answers = answers;
  app.settle = async () => { for (let i = 0; i < 3; i++) { app.runTimers(0); await app.tick(); } };
  app.sent = cmd => app.calls.filter(c => c.cmd === cmd);
  app.sheet = () => app.el('#sheet').innerHTML || '';
  app.says = () => wordsOf(app.sheet());
  // The stand-in page keeps a sheet's markup but not the text of the elements inside it. The dialog reads its own
  // heading before a late feed may redraw it, so the heading is given the text the markup holds.
  app.heading = () => { app.el('#sheet [data-ok-updt]').textContent = wordsOf((app.sheet().match(/<h2 data-ok-updt>[\s\S]*?<\/h2>/) || [''])[0]); };
  app.press = async what => { app.click(`button[data-ok-upd="${what}"]`, '#sheet'); await app.settle(); };
  app.poll = async () => { for (const t of app.intervals.filter(i => i.ms === 500).slice(-1)) t.fn(); await app.settle(); };
  await app.settle();
  return app;
}
const buttons = html => (html.match(/<button\b/g) || []).length;
const plain = v => JSON.parse(JSON.stringify(v));
const seen = [];
const look = app => { const html = app.sheet(); seen.push(html); return html; };

test('at launch an update on offer only lights the notice and the ? menu; no dialog opens', async () => {
  const app = await open();
  assert.equal(app.requests.filter(r => r === '/api/system/check-update').length, 1);
  assert.doesNotMatch(app.sheet(), /data-ok-updt/);
  const notice = app.el('#notice');
  assert.equal(notice.hidden, false);
  assert.match(notice.textContent, new RegExp(`OfficeKit ${NEXT.replaceAll('.', '\\.')} is available\\. You have ${VERSION.replaceAll('.', '\\.')}\\.`));
  assert.equal(buttons(notice.innerHTML), 1, 'the notice has only its × button; Update… and What’s new are links');
  assert.equal(app.run('UPD.avail'), true, 'the ? menu shows its dot');
});

test('at launch nothing shows when OfficeKit is up to date or the update server cannot be reached', async () => {
  for (const update of [CURRENT, { status: 'unavailable' }, { __status: 500, body: {} }]) {
    const app = await open({ update });
    assert.doesNotMatch(app.sheet(), /data-ok-updt/);
    assert.notEqual(app.el('#notice').dataset.okKind, 'update');
    assert.equal(app.run('UPD.avail'), false);
  }
});

test('asking with an update on offer shows both versions, the notes in groups and two buttons', async () => {
  const app = await open();
  app.run('ACT.update()'); await app.settle();
  const html = look(app);
  assert.match(app.says(), new RegExp(`^OfficeKit ${NEXT.replaceAll('.', '\\.')} is available You have ${VERSION.replaceAll('.', '\\.')}\\. Download size: 48 MB\\.`));
  assert.match(html, /<div class="ok-relg">New<\/div><ul><li>Faster previews<\/li><\/ul><div class="ok-relg">Fixed<\/div><ul><li>A crash on quit<\/li><\/ul>/, 'grouped bullets, never raw Markdown');
  assert.doesNotMatch(html, /##|- Faster/);
  assert.match(html, /The download happens here and is checked before you install it\. Your data and settings stay\./);
  assert.equal(buttons(html), 2);
  assert.match(html, /data-act="close">Not now<\/button><button class="btn primary" data-ok-upd="dl">Download update</);
  assert.equal(app.run('UPD.avail'), true, 'the dot stays while the update waits');
});

test('release notes, versions and feed lines are drawn as text, never as markup', async () => {
  const hostile = { ...OFFER, latest_version: `9.9.9${EVIL}`, current_version: `1${EVIL}`, release_notes: `${EVIL} plain prose notes` };
  const app = await open({ update: hostile, native: { release_feed_fetch: refuse('offline') } });
  app.run('ACT.update()'); await app.settle();
  for (const html of [look(app), app.el('#notice').innerHTML]) {
    assert.doesNotMatch(html, /<img|<script/i);
    assert.match(html, /&lt;img src=x onerror=alert\(1\)&gt;/);
  }
  assert.match(app.sheet(), /<div class="ok-relbox" tabindex="0" aria-label="Release notes"><p>&lt;img/, 'plain-prose notes show as wrapped text');
  // The same for a feed's lines, in the dialog and in What's new.
  const feed = feedText([[NEXT, [`Line ${EVIL}`]]]);
  const fed = await open({ native: { release_feed_fetch: feed } });
  fed.run('ACT.update()'); await fed.settle();
  fed.run('closeSheet()'); fed.run('ACT.update()'); await fed.settle();
  assert.doesNotMatch(fed.sheet(), /<img|<script/i);
  assert.match(fed.sheet(), /<li>Line &lt;img src=x onerror=alert\(1\)&gt;/);
  fed.run('whatsNew()'); await fed.settle();
  const list = fed.el('#ok-wn').innerHTML;
  assert.doesNotMatch(list, /<img|<script/i);
  assert.match(list, /<li>Line &lt;img src=x onerror=alert\(1\)&gt;/);
});

test('a release without a checksum or a size offers no in-app download', async () => {
  for (const drop of ['download_sha256', 'download_size']) {
    const app = await open({ update: { ...OFFER, [drop]: drop === 'download_size' ? 0 : '' } });
    app.run('ACT.update()'); await app.settle();
    const html = look(app);
    assert.doesNotMatch(html, /data-ok-upd="dl"/);
    assert.match(html, /This release is not set up for in-app download yet\. Get it from officekit\.app\./);
    assert.equal(buttons(html), 1);
    app.run('ACT.updatedlg()'); await app.settle();
    assert.deepEqual(app.sent('update_download_start'), []);
  }
});

test('up to date and cannot-check each say so with one Close button', async () => {
  const current = await open({ update: CURRENT });
  current.run('ACT.update()'); await current.settle();
  assert.equal(current.says(), `You’re up to date OfficeKit ${VERSION} is the latest release. Close`);
  assert.equal(buttons(look(current)), 1);
  for (const update of [{ status: 'unavailable' }, { __status: 500, body: {} }]) {
    const app = await open({ update });
    app.run('ACT.update()'); await app.settle();
    assert.equal(app.says(), 'Couldn’t check for updates OfficeKit couldn’t reach the update server. Everything else keeps working offline. Try again later. Close');
    assert.equal(buttons(look(app)), 1);
  }
});

test('Download update sends exactly the checked fields to the shell and then follows the download', async () => {
  const app = await open();
  app.run('ACT.update()'); await app.settle();
  app.answers.update_download_status = { state: 'downloading', version: NEXT, received: 12_000_000, total: 48_000_000 };
  await app.press('dl');
  assert.deepEqual(plain(app.sent('update_download_start').map(c => c.args)), [{ version: NEXT, url: OFFER.download_url, sha256: SHA, size: 48_000_000 }]);
  assert.ok(app.intervals.some(i => i.ms === 500), 'the dialog asks the shell twice a second');
  const html = look(app);
  assert.match(app.says(), new RegExp(`^Downloading OfficeKit ${NEXT.replaceAll('.', '\\.')} 12 MB of 48 MB · 25%`));
  assert.match(html, /role="progressbar" aria-label="Download progress" aria-valuemin="0" aria-valuemax="100" aria-valuenow="25"/);
  assert.equal(buttons(html), 1);
  assert.match(html, /data-ok-upd="cancel">Cancel download</);
});

test('a download that cannot start shows the shell’s reason and Try again', async () => {
  const app = await open({ native: { update_download_start: refuse('Not enough free space in Downloads.') } });
  app.run('ACT.update()'); await app.settle();
  await app.press('dl');
  assert.equal(app.says(), 'The download didn’t finish Not enough free space in Downloads. Nothing was installed. Close Try again');
  assert.match(look(app), /class="btn primary" data-ok-upd="dl">Try again</);
  const odd = await open({ native: { update_download_start: refuse({ code: 7 }) } });
  odd.run('ACT.update()'); await odd.settle();
  await odd.press('dl');
  assert.match(odd.says(), /^The download didn’t finish The download could not start\. Nothing was installed\./);
});

test('a downloaded update says what installing does and offers Install and restart, with Later', async () => {
  const app = await open({ native: { update_download_status: { state: 'ready', version: NEXT, path: '/Users/someone/Downloads/OfficeKit.dmg' } } });
  app.run('ACT.update()'); await app.settle();
  const html = look(app);
  assert.match(app.says(), new RegExp(`^OfficeKit ${NEXT.replaceAll('.', '\\.')} is ready to install Downloaded to your Downloads folder and checked against the published checksum\\. OfficeKit will close, replace itself in Applications and open again\\. It takes a few seconds\\.`));
  assert.match(html, /data-act="close">Later<\/button><button class="btn primary" data-ok-upd="install">Install and restart</);
  assert.match(html, /<a class="link" data-ok-upd="finder">Show in Finder<\/a>/);
  assert.doesNotMatch(html, /\/Users\/|\.dmg/, 'never a path');
  assert.equal(buttons(html), 2);
  assert.equal(app.requests.filter(r => r === '/api/system/check-update').length, 1, 'a finished download is shown, not checked for again');
  app.click('a[data-ok-upd="finder"]', '#sheet'); await app.settle();
  assert.deepEqual(plain(app.sent('update_installer_open').map(c => c.args)), [{ reveal: true }]);
});

test('asking again during a download shows its progress instead of checking again', async () => {
  const app = await open({ native: { update_download_status: { state: 'downloading', version: NEXT, received: 24_000_000, total: 48_000_000 } } });
  const before = app.requests.filter(r => r === '/api/system/check-update').length;
  app.run('ACT.update()'); await app.settle();
  assert.match(app.says(), /^Downloading OfficeKit 9\.9\.9 24 MB of 48 MB · 50%/);
  assert.equal(app.requests.filter(r => r === '/api/system/check-update').length, before);
  look(app);
});

test('cancelling returns to the release on offer once the shell reports idle', async () => {
  const app = await open();
  app.run('ACT.update()'); await app.settle();
  app.answers.update_download_status = { state: 'downloading', version: NEXT, received: 1, total: 48_000_000 };
  await app.press('dl');
  app.answers.update_download_status = { state: 'idle' };
  await app.press('cancel');
  assert.equal(app.sent('update_download_cancel').length, 1);
  assert.match(app.says(), /^OfficeKit 9\.9\.9 is available/);
});

test('a download the shell reports as failed shows its message', async () => {
  const app = await open();
  app.run('ACT.update()'); await app.settle();
  app.answers.update_download_status = { state: 'downloading', version: NEXT, received: 1, total: 48_000_000 };
  await app.press('dl');
  app.answers.update_download_status = { state: 'failed', message: 'The download did not match the published checksum.' };
  await app.poll();
  assert.equal(app.says(), 'The download didn’t finish The download did not match the published checksum. Nothing was installed. Close Try again');
  look(app);
});

test('without the desktop shell Check for updates still checks and reports, and a download is refused in words', async () => {
  const app = await open({ shell: false });
  app.run('ACT.update()'); await app.settle();
  assert.match(app.says(), /^OfficeKit 9\.9\.9 is available/);
  await app.press('dl');
  assert.match(app.says(), /^The download didn’t finish The download could not start\. Nothing was installed\./);
});

test('closing the dialog stops the questions to the shell', async () => {
  const app = await open({ native: { update_download_status: { state: 'downloading', version: NEXT, received: 1, total: 2 } } });
  app.run('ACT.update()'); await app.settle();
  const asked = () => app.sent('update_download_status').length;
  app.run('closeSheet()');
  await app.poll();
  const after = asked();
  await app.poll(); await app.poll();
  assert.equal(asked(), after + 0, 'no more questions once the dialog is closed');
  assert.equal(app.run('typeof ACT.update'), 'function');
});

test('the feed fills in every version since the installed one, asked for once per release on offer', async () => {
  const feed = feedText([[NEXT, ['Newest thing']], ['9.9.8', ['Middle thing']], [VERSION, ['Already here']], ['0.0.1', ['Ancient']]]);
  let deliver;
  const app = await open({ native: { release_feed_fetch: () => new Promise(resolve => { deliver = resolve; }) } });
  app.run('ACT.update()'); await app.settle();
  assert.match(app.sheet(), /<li>Faster previews<\/li>/, 'the release’s own notes until the feed arrives');
  app.heading(); deliver(feed); await app.settle();
  const html = look(app);
  assert.match(html, new RegExp(`What’s new since ${VERSION.replaceAll('.', '\\.')} · 2 releases`));
  assert.match(html, /<b>9\.9\.9<\/b>[\s\S]*Newest thing[\s\S]*<b>9\.9\.8<\/b>[\s\S]*Middle thing/);
  assert.doesNotMatch(html, /Already here|Ancient|Faster previews/);
  app.run('closeSheet()'); app.run('ACT.update()'); await app.settle();
  assert.equal(app.sent('release_feed_fetch').length, 1);
});

test('a feed that fails, cannot be read or has nothing for this range leaves the release’s own notes', async () => {
  for (const answer of [refuse('offline'), 'not json', '{"schema":99}', feedText([['0.0.1', ['Ancient']]])]) {
    const app = await open({ native: { release_feed_fetch: answer } });
    app.run('ACT.update()'); await app.settle();
    assert.match(app.sheet(), /<li>Faster previews<\/li>/);
    assert.doesNotMatch(app.sheet(), /Ancient/);
  }
});

test('a feed that arrives after the dialog moved on does not redraw it', async () => {
  let deliver;
  const app = await open({ native: { release_feed_fetch: () => new Promise(resolve => { deliver = resolve; }) } });
  app.run('ACT.update()'); await app.settle();
  app.answers.update_download_status = { state: 'downloading', version: NEXT, received: 1, total: 48_000_000 };
  await app.press('dl');
  app.heading(); deliver(feedText([[NEXT, ['Late line']]])); await app.settle();
  assert.match(app.says(), /^Downloading OfficeKit/);
  assert.doesNotMatch(app.sheet(), /Late line/);
});

test('installing waits while dictation is recording and never starts the swap', async () => {
  const app = await open({ native: { update_download_status: { state: 'ready', version: NEXT }, dictation_hotkey_status: { state: 'recording' } } });
  app.run('ACT.update()'); await app.settle();
  await app.press('install');
  assert.equal(app.says(), 'Finish what is running first Dictation is recording. Stop it, then install. Close');
  assert.deepEqual(app.sent('update_install_and_restart'), []);
  look(app);
  app.answers.dictation_hotkey_status = { state: 'idle' };
  app.run('ACT.update()'); await app.settle();
  await app.press('install');
  assert.deepEqual(plain(app.sent('update_install_and_restart').map(c => c.args)), [{ fallback: false }]);
  const order = app.calls.map(c => c.cmd).filter(c => ['dictation_hotkey_status', 'update_install_and_restart'].includes(c));
  assert.equal(order.at(-2), 'dictation_hotkey_status', 'the recording check comes before the install');
});

test('Install and restart returns at once and then shows each step as the shell reports it', async () => {
  const app = await open({ native: { update_download_status: { state: 'ready', version: NEXT }, dictation_hotkey_status: { state: 'idle' } } });
  app.run('ACT.update()'); await app.settle();
  app.answers.update_download_status = { state: 'installing', version: NEXT, step: 'opening', copied: 0, total: 0 };
  await app.press('install');
  assert.match(app.says(), /^Installing OfficeKit 9\.9\.9 Opening the update Checking it is signed by OfficeKit Copying the new version Closing and reopening OfficeKit Keep working/);
  assert.match(app.sheet(), /<li class="run" aria-current="step">/);
  assert.equal(buttons(look(app)), 0, 'nothing to press while it installs');
  app.answers.update_download_status = { state: 'installing', version: NEXT, step: 'copying', copied: 50, total: 200 };
  await app.poll();
  assert.match(app.sheet(), /<li class="done">[\s\S]*<li class="done">[\s\S]*<li class="run" aria-current="step">[\s\S]*Copying the new version<div class="prog" role="progressbar" aria-label="Copy progress"[^>]*aria-valuenow="25"/);
  app.answers.update_download_status = { state: 'installing', version: NEXT, step: 'reopening', copied: 200, total: 200 };
  await app.poll();
  assert.match(app.says(), /^Reopening OfficeKit… .*OfficeKit closes now and opens again on 9\.9\.9\.$/);
});

test('a failed install names the step and its reason, says the old version stays and offers Try again', async () => {
  const app = await open({ native: { update_download_status: { state: 'install_failed', version: NEXT, step: 'checking', note: 'The signature is not OfficeKit’s.', message: `The update was not installed. OfficeKit ${VERSION} is still here.` } } });
  app.run('ACT.update()'); await app.settle();
  const html = look(app);
  assert.equal(app.says(), `The update didn’t install The update was not installed. OfficeKit ${VERSION} is still here. Opening the update Checking it is signed by OfficeKit The signature is not OfficeKit’s. Close Try again`);
  assert.match(html, /<li class="done">[\s\S]*<li class="bad">/);
  assert.doesNotMatch(html, /Copying the new version/, 'the list ends at the step that failed');
  assert.match(html, /class="btn primary" data-ok-upd="install">Try again</);
  assert.equal(buttons(html), 2);
});

test('when OfficeKit cannot replace itself, the dialog offers Open installer and quit, which installs nothing in place', async () => {
  const why = 'OfficeKit cannot replace itself here. Move it to Applications, or open the installer.';
  const app = await open({ native: { update_download_status: { state: 'ready', version: NEXT }, dictation_hotkey_status: { state: 'idle' }, update_install_and_restart: args => (args.fallback ? null : refuse(why)) } });
  app.run('ACT.update()'); await app.settle();
  await app.press('install');
  assert.equal(app.says(), `OfficeKit can’t replace itself here ${why} Close Open installer and quit`);
  assert.equal(buttons(look(app)), 2);
  const before = app.sheet();
  await app.press('openinst');
  assert.deepEqual(plain(app.sent('update_install_and_restart').map(c => c.args)), [{ fallback: false }, { fallback: true }]);
  assert.equal(app.sheet(), before, 'no install steps: the shell opens the installer and quits');
  assert.ok(!app.calls.slice(-1).some(c => c.cmd === 'dictation_hotkey_status'), 'the fallback does not wait on dictation');
});

test('an install that fails shows the shell’s sentence, or says nothing was changed', async () => {
  for (const [thrown, says] of [['The update image is damaged.', 'The update image is damaged.'], [{ odd: true }, 'The update could not be installed. Nothing was changed.']]) {
    const app = await open({ native: { update_download_status: { state: 'ready', version: NEXT }, dictation_hotkey_status: { state: 'idle' }, update_install_and_restart: refuse(thrown) } });
    app.run('ACT.update()'); await app.settle();
    await app.press('install');
    assert.equal(app.says(), `The download didn’t finish ${says} Nothing was installed. Close Try again`);
  }
});

test('after an install the reopened app says once that it updated, with What’s new and no Update link', async () => {
  const app = await open({ update: CURRENT, native: { update_install_outcome: { installed: true, from: '1.0.0', to: VERSION } } });
  const notice = app.el('#notice');
  assert.equal(notice.dataset.okKind, 'outcome');
  assert.equal(notice.textContent.replace(/\s+/g, ' ').trim(), `Updated to OfficeKit ${VERSION}. Your data and settings stayed. What’s new`);
  assert.match(notice.innerHTML, /data-act="whatsinstalled"/);
  assert.doesNotMatch(notice.innerHTML, /updatedlg/);
  assert.equal(buttons(notice.innerHTML), 1);
  app.run('ACT.closenotice()'); await app.settle();
  assert.notEqual(app.el('#notice').dataset.okKind, 'outcome', 'said once');
  assert.equal(app.sent('update_install_outcome').length, 1);
});

test('when the swap failed and the old version reopened, the notice says nothing was changed', async () => {
  const app = await open({ update: CURRENT, native: { update_install_outcome: { installed: false, from: VERSION, to: NEXT } } });
  const notice = app.el('#notice');
  assert.equal(notice.textContent.replace(/\s+/g, ' ').trim(), `The update didn’t install. Nothing was changed. OfficeKit ${VERSION} is still installed.`);
  assert.match(notice.className, /\bwarn\b/);
  assert.doesNotMatch(notice.innerHTML, /whatsinstalled|whatsnew/);
});

test('no outcome, an outcome without a version, or no desktop shell leaves the notice alone', async () => {
  for (const options of [{ native: { update_install_outcome: null } }, { native: { update_install_outcome: { installed: true, to: '' } } }, { native: { update_install_outcome: refuse('x') } }, { shell: false }]) {
    const app = await open({ update: CURRENT, ...options });
    assert.notEqual(app.el('#notice').dataset.okKind, 'outcome');
  }
});

test('What’s new loads the feed through the shell, checks it, and shows only the versions newer than this one', async () => {
  const feed = feedText([[NEXT, ['Newest thing']], [VERSION, ['Already here']], ['0.0.1', ['Ancient']]]);
  const app = await open({ native: { release_feed_fetch: feed, update_install_outcome: { installed: true, from: '1.0.0', to: VERSION } } });
  app.run('whatsNew()'); await app.settle();
  assert.equal(app.sent('release_feed_fetch').length >= 1, true);
  const html = app.el('#ok-wn').innerHTML;
  assert.match(html, /<b>9\.9\.9<\/b>[\s\S]*<div class="ok-relg">New<\/div><ul><li>Newest thing<\/li>/);
  assert.doesNotMatch(html, /Already here|Ancient/, 'only newer versions, even while the Updated to notice shows');
  assert.equal(buttons(app.sheet()), 1);
  for (const [answer, says] of [['not json', 'What’s new could not be read.'], [refuse('The feed host did not answer.'), 'The feed host did not answer.'], [refuse('license_required'), 'What’s new could not be loaded.'], [feedText([[VERSION, ['Already here']]]), 'You’re up to date.']]) {
    const other = await open({ update: CURRENT, native: { release_feed_fetch: answer } });
    other.run('whatsNew()'); await other.settle();
    assert.equal(other.el('#ok-wn').textContent, says);
  }
});

test('after an update What’s new leads with the version just installed, and says when its notes are missing', async () => {
  const feed = feedText([[NEXT, ['Newest thing']], [VERSION, ['Just installed']], ['0.0.1', ['Ancient']]]);
  const app = await open({ update: CURRENT, native: { release_feed_fetch: feed } });
  app.run('ACT.whatsinstalled()'); await app.settle();
  assert.match(app.el('#ok-wn').innerHTML, /Newest thing[\s\S]*Just installed/);
  assert.doesNotMatch(app.el('#ok-wn').innerHTML, /Ancient|aren’t available/);
  const newerOnly = await open({ update: CURRENT, native: { release_feed_fetch: feedText([[NEXT, ['Newest thing']]]) } });
  newerOnly.run('ACT.whatsinstalled()'); await newerOnly.settle();
  assert.match(newerOnly.el('#ok-wn').innerHTML, /<p class="sub">Notes for this version aren’t available yet\.<\/p>[\s\S]*Newest thing/, 'a newer version’s notes do not stand in');
  const none = await open({ update: CURRENT, native: { release_feed_fetch: feedText([['0.0.1', ['Ancient']]]) } });
  none.run('ACT.whatsinstalled()'); await none.settle();
  assert.equal(none.el('#ok-wn').textContent, 'Notes for this version aren’t available yet.');
});

test('a private beta is never told about an update', async () => {
  const app = await open({ release: { profile: 'private-beta', tool_ids: [] }, native: { update_install_outcome: { installed: true, to: VERSION } } });
  assert.equal(app.requests.filter(r => r === '/api/system/check-update').length, 0);
  assert.deepEqual(app.sent('update_install_outcome'), []);
  assert.notEqual(app.el('#notice').dataset.okKind, 'update');
  for (const t of app.intervals.filter(i => i.ms === 6 * 60 * 60 * 1000)) t.fn();
  await app.settle();
  assert.equal(app.requests.filter(r => r === '/api/system/check-update').length, 0, 'nor on the six-hour timer');
});

test('no update screen shows more than three buttons, and none calls alert()', () => {
  assert.ok(seen.length >= 14, `${seen.length} screens seen`);
  for (const html of seen) assert.ok(buttons(html) <= 3, html.slice(0, 80));
  for (const file of ['ui/wire/help.js', 'ui/wire/native.js', 'ui/data/help.js']) assert.doesNotMatch(fs.readFileSync(new URL(`../${file}`, import.meta.url), 'utf8'), /\balert\(/, file);
});
