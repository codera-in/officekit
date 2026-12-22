import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';
import vm from 'node:vm';

const html = fs.readFileSync(new URL('../index.html', import.meta.url), 'utf8');
const START = '// In-App Auto-Update Checker';
const END = '// In-Built Support & Bug Reporting Modal';
const source = html.slice(html.indexOf(START), html.indexOf(END));

class FakeNode {
  constructor(tag = 'div') {
    this.tag = tag;
    this.children = [];
    this.attrs = {};
    this.classes = new Set();
    this.style = {};
    this.text = '';
    this.id = '';
    this.dataset = {};
    this.focused = false;
    this.classList = {
      contains: name => this.classes.has(name),
      add: name => { this.classes.add(name); },
      remove: name => { this.classes.delete(name); },
      toggle: (name, force) => { if (force === undefined ? !this.classes.has(name) : force) this.classes.add(name); else this.classes.delete(name); },
    };
  }
  set className(value) { this.classes = new Set(String(value).split(/\s+/).filter(Boolean)); }
  get className() { return [...this.classes].join(' '); }
  set textContent(value) { this.text = String(value); }
  get textContent() { return this.text + this.children.map(child => (typeof child === 'string' ? child : child.textContent)).join(''); }
  get lastElementChild() { return this.children.at(-1) ?? null; }
  append(...nodes) { this.children.push(...nodes); }
  replaceChildren() { this.children = []; this.text = ''; }
  setAttribute(name, value) { this.attrs[name] = String(value); }
  getAttribute(name) { return this.attrs[name] ?? null; }
  focus() { this.focused = true; }
  all(predicate, found = []) {
    for (const child of this.children) {
      if (typeof child === 'string') continue;
      if (predicate(child)) found.push(child);
      child.all(predicate, found);
    }
    return found;
  }
}

// The release-feed module as the page loads it (window === globalThis there).
function feedApi() {
  const context = { window: {} };
  vm.createContext(context);
  vm.runInContext(fs.readFileSync(new URL('../assets/officekit-release-feed.js', import.meta.url), 'utf8'), context);
  return context.window.OfficeKitReleaseFeed;
}

function load({ unlocked = true, invoke, fetchResult, feed = false } = {}) {
  const dialog = new FakeNode();
  dialog.className = 'hidden fixed inset-0';
  const body = new FakeNode();
  const dot = new FakeNode('span');
  dot.className = 'hidden';
  const byId = { 'update-dialog': dialog, 'update-dialog-body': body, 'update-badge-dot': dot };
  for (const id of ['update-banner', 'update-banner-open', 'update-banner-title', 'update-banner-detail', 'update-banner-whatsnew', 'update-banner-dismiss']) {
    byId[id] = new FakeNode(id === 'update-banner' ? 'div' : 'button');
    byId[id].hidden = id === 'update-banner';
  }
  const calls = [];
  const timers = [];
  const context = {
    document: {
      createElement: tag => new FakeNode(tag),
      getElementById: id => byId[id] ?? null,
      activeElement: null,
    },
    window: invoke === undefined ? {} : { __TAURI__: { core: { invoke: async (command, args) => { calls.push([command, args]); return invoke(command, args); } } } },
    HTMLElement: FakeNode,
    setInterval: callback => { timers.push(callback); return timers.length; },
    clearInterval: () => {},
    fetch: async () => fetchResult(),
    officekitLicenseUnlocked: () => unlocked,
    officekitApiUrl: path => path,
  };
  if (feed) context.OfficeKitReleaseFeed = feedApi();
  vm.createContext(context);
  vm.runInContext(source, context);
  const buttons = () => body.all(node => node.tag === 'button' && !node.classes.has('ok-text-link'));
  return {
    context, dialog, body, dot, calls, timers, byId,
    visible: () => !dialog.classes.has('hidden'),
    labels: () => buttons().map(node => node.text),
    link: () => body.all(node => node.classes.has('ok-text-link'))[0],
    title: () => body.all(node => node.tag === 'h3')[0]?.text,
    info: () => vm.runInContext('officekitUpdateInfo', context),
  };
}

const AVAILABLE = {
  status: 'update_available', update_available: true, current_version: '1.0.121', latest_version: '1.0.124',
  release_notes: 'Notarized build.', download_url: 'https://officekit.app/get',
  download_sha256: 'a'.repeat(64), download_size: 247904819,
};
const answer = data => () => ({ ok: true, json: async () => data });

test('the update code never calls alert(), which the desktop window does not display', () => {
  assert.ok(source.length > 2000, 'the update block was found');
  assert.doesNotMatch(source, /\balert\(/);
});

test('at launch an available update only lights the green dot', async () => {
  const app = load({ fetchResult: answer(AVAILABLE) });
  await app.context.checkAppUpdates(false);
  assert.equal(app.dot.classes.has('hidden'), false);
  assert.equal(app.visible(), false, 'no dialog opens by itself');
  assert.equal(app.info().latest_version, '1.0.124');
});

test('at launch nothing shows when up to date, unavailable or locked', async () => {
  for (const data of [{ status: 'up_to_date', update_available: false, current_version: '1.0.124' }, { status: 'unavailable', update_available: false }]) {
    const app = load({ fetchResult: answer(data) });
    await app.context.checkAppUpdates(false);
    assert.equal(app.visible(), false);
    assert.equal(app.dot.classes.has('hidden'), true);
  }
  const locked = load({ unlocked: false, fetchResult: () => { throw new Error('no network while locked'); } });
  await locked.context.checkAppUpdates(true);
  assert.equal(locked.visible(), false);
});

test('clicking the refresh button with an update shows the versions, notes and two buttons, and the ? dot stays while an update is waiting', async () => {
  const app = load({ invoke: () => ({ state: 'idle' }), fetchResult: answer(AVAILABLE) });
  app.dot.classes.delete('hidden');
  await app.context.checkAppUpdates(true);
  assert.equal(app.visible(), true);
  assert.equal(app.title(), 'OfficeKit 1.0.124 is available');
  assert.match(app.body.textContent, /You have 1\.0\.121\. Download size: 248 MB\./);
  assert.match(app.body.textContent, /Notarized build\./);
  assert.deepEqual(app.labels(), ['Not now', 'Download update']);
  // The dot sits on the ? button and means "an update is waiting in the menu"; it clears only once there is none.
  assert.equal(app.dot.classes.has('hidden'), false);
});

test('release notes are rendered as text, never as markup', async () => {
  const app = load({ fetchResult: answer({ ...AVAILABLE, release_notes: '<img src=x onerror=alert(1)>' }) });
  await app.context.checkAppUpdates(true);
  const notes = app.body.all(node => node.text.includes('<img'))[0];
  assert.equal(notes.text, '<img src=x onerror=alert(1)>');
  assert.equal(app.body.all(node => node.tag === 'img').length, 0);
});

test('a manifest without a checksum offers no in-app download', async () => {
  const app = load({ fetchResult: answer({ ...AVAILABLE, download_sha256: null, download_size: null }) });
  await app.context.checkAppUpdates(true);
  assert.deepEqual(app.labels(), ['Close']);
  assert.match(app.body.textContent, /officekit\.app/);
});

test('up to date and cannot-check each show one Close button', async () => {
  const current = load({ fetchResult: answer({ status: 'up_to_date', update_available: false, current_version: '1.0.124' }) });
  await current.context.checkAppUpdates(true);
  assert.equal(current.title(), "You're up to date");
  assert.match(current.body.textContent, /OfficeKit 1\.0\.124 is the latest release\./);
  assert.deepEqual(current.labels(), ['Close']);

  const down = load({ fetchResult: answer({ status: 'unavailable', update_available: false }) });
  await down.context.checkAppUpdates(true);
  assert.equal(down.title(), "Couldn't check for updates");
  assert.deepEqual(down.labels(), ['Close']);

  const broken = load({ fetchResult: () => { throw new Error('offline'); } });
  await broken.context.checkAppUpdates(true);
  assert.equal(broken.title(), "Couldn't check for updates");
  const bad = load({ fetchResult: () => ({ ok: false }) });
  await bad.context.checkAppUpdates(true);
  assert.equal(bad.title(), "Couldn't check for updates");
});

test('Download update sends exactly the verified fields to the shell and starts polling', async () => {
  let state = { state: 'idle' };
  const app = load({ invoke: command => (command === 'update_download_start' ? (state = { state: 'downloading', version: '1.0.124', received: 1000, total: 4000 }, null) : state), fetchResult: answer(AVAILABLE) });
  await app.context.checkAppUpdates(true);
  await app.context.startUpdateDownload();
  const started = app.calls.find(([command]) => command === 'update_download_start');
  assert.equal(JSON.stringify(started[1]), JSON.stringify({
    version: '1.0.124', url: 'https://officekit.app/get', sha256: 'a'.repeat(64), size: 247904819,
  }));
  assert.equal(app.timers.length, 1, 'a poll timer is running');
  await app.context.officekitUpdateRefresh();
  assert.equal(app.title(), 'Downloading OfficeKit 1.0.124');
  const bar = app.body.all(node => node.getAttribute('role') === 'progressbar')[0];
  assert.equal(bar.getAttribute('aria-valuenow'), '25');
  assert.match(app.body.textContent, /1 MB of 1 MB|0 MB of|1 MB of 4 MB/);
  assert.deepEqual(app.labels(), ['Cancel download']);
});

test('a download that cannot start shows the reason and Try again', async () => {
  const app = load({
    invoke: command => { if (command === 'update_download_start') throw 'A download is already running.'; return { state: 'idle' }; },
    fetchResult: answer(AVAILABLE),
  });
  await app.context.checkAppUpdates(true);
  await app.context.startUpdateDownload();
  assert.equal(app.title(), "The download didn't finish");
  assert.match(app.body.textContent, /A download is already running\. Nothing was installed\./);
  assert.deepEqual(app.labels(), ['Close', 'Try again']);
});

test('a finished download offers Install and restart and a Show in Finder link, never a path', async () => {
  const ready = { state: 'ready', version: '1.0.124', file_name: 'OfficeKit_1.0.124_aarch64.dmg' };
  const app = load({ invoke: () => ready, fetchResult: answer(AVAILABLE) });
  await app.context.checkAppUpdates(true);
  assert.equal(app.title(), 'OfficeKit 1.0.124 is ready to install');
  // Install and restart (approved 2026-12-05, item 5); the installer stays one click away through Show in Finder.
  assert.deepEqual(app.labels(), ['Later', 'Install and restart']);
  assert.equal(app.link().text, 'Show in Finder');
  assert.equal(app.link().getAttribute('data-officekit-click'), 'openUpdateInstaller(true)');
  assert.doesNotMatch(app.body.textContent, /\/Users\//);
  await app.context.openUpdateInstaller(false);
  assert.equal(JSON.stringify(app.calls.at(-1)), JSON.stringify(['update_installer_open', { reveal: false }]));
  await app.context.openUpdateInstaller(true);
  assert.equal(JSON.stringify(app.calls.at(-1)), JSON.stringify(['update_installer_open', { reveal: true }]));
});

test('a refresh click during a download shows its progress instead of checking again', async () => {
  let fetched = 0;
  const app = load({
    invoke: () => ({ state: 'downloading', version: '1.0.124', received: 10, total: 100 }),
    fetchResult: () => { fetched += 1; return { ok: true, json: async () => AVAILABLE }; },
  });
  await app.context.checkAppUpdates(true);
  assert.equal(fetched, 0);
  assert.equal(app.title(), 'Downloading OfficeKit 1.0.124');
  assert.equal(app.timers.length, 1);
});

test('cancelling returns to the update-found view once the shell reports idle', async () => {
  let state = { state: 'idle' };
  const app = load({ invoke: command => { if (command === 'update_download_cancel') state = { state: 'idle' }; return state; }, fetchResult: answer(AVAILABLE) });
  await app.context.checkAppUpdates(true);
  state = { state: 'downloading', version: '1.0.124', received: 5, total: 10 };
  await app.context.cancelUpdateDownload();
  await app.context.officekitUpdateRefresh();
  assert.ok(app.calls.some(([command]) => command === 'update_download_cancel'));
  assert.equal(app.title(), 'OfficeKit 1.0.124 is available');
});

test('a failed download reported by the shell shows its plain message', async () => {
  const app = load({ invoke: () => ({ state: 'failed', version: '1.0.124', message: 'The downloaded file did not match its checksum.' }), fetchResult: answer(AVAILABLE) });
  await app.context.checkAppUpdates(true);
  await app.context.officekitUpdateRefresh();
  assert.match(app.body.textContent, /did not match its checksum\. Nothing was installed\./);
});

test('outside the desktop shell the refresh button still checks and reports', async () => {
  const app = load({ fetchResult: answer(AVAILABLE) });
  await app.context.checkAppUpdates(true);
  assert.equal(app.title(), 'OfficeKit 1.0.124 is available');
  await app.context.startUpdateDownload();
  assert.equal(app.title(), "The download didn't finish");
  assert.match(app.body.textContent, /Downloads work in the desktop app|could not start/i);
});

test('only a click on the backdrop closes the dialog, and Close stops the polling', async () => {
  const app = load({ invoke: () => ({ state: 'idle' }), fetchResult: answer(AVAILABLE) });
  await app.context.checkAppUpdates(true);
  const inner = new FakeNode();
  app.context.closeUpdateDialog.call(app.dialog, { target: inner });
  assert.equal(app.visible(), true, 'a click inside the dialog keeps it open');
  app.context.closeUpdateDialog.call(app.dialog, { target: app.dialog });
  assert.equal(app.visible(), false);
  app.context.closeUpdateDialog();
  assert.equal(app.visible(), false, 'closing twice is harmless');
});

test('no update screen shows more than three buttons', async () => {
  const views = [
    load({ fetchResult: answer(AVAILABLE) }),
    load({ invoke: () => ({ state: 'ready', version: '1.0.124' }), fetchResult: answer(AVAILABLE) }),
    load({ invoke: () => ({ state: 'downloading', version: '1.0.124', received: 1, total: 2 }), fetchResult: answer(AVAILABLE) }),
    load({ fetchResult: answer({ status: 'unavailable' }) }),
  ];
  for (const app of views) {
    await app.context.checkAppUpdates(true);
    assert.ok(app.labels().length >= 1 && app.labels().length <= 3, app.labels().join('|'));
  }
});

test('the markup, the delegated actions and the Escape key are wired', () => {
  assert.match(html, /<div id="update-dialog" data-officekit-click="closeUpdateDialog\(event\)" class="hidden /);
  assert.match(html, /id="update-dialog-body" aria-live="polite"/);
  assert.match(html, /role="dialog" aria-modal="true" aria-labelledby="update-dialog-title"/);
  const allowlist = html.slice(html.indexOf('const OFFICEKIT_DELEGATED_ACTIONS'), html.indexOf('function officekitParseDelegatedArguments'));
  for (const name of ['closeUpdateDialog', 'startUpdateDownload', 'cancelUpdateDownload', 'openUpdateInstaller']) {
    assert.ok(allowlist.includes(`'${name}'`), `${name} is a delegated action`);
  }
  assert.match(html, /closeCrashModal\(\);\n\s+closeUpdateDialog\(\);/);
  for (const action of [...source.matchAll(/action: '([A-Za-z]+)\(/g)].map(match => match[1])) {
    assert.ok(allowlist.includes(`'${action}'`), `${action} used by the dialog is allowed`);
  }
});

// Release notes in the update dialog (approved mock update-dialog-release-notes, 2026-12-16).
const settle = () => new Promise(resolve => setImmediate(resolve));
const MARKDOWN = { ...AVAILABLE, release_notes: '### New\n- Clean up lists System Data.\n\n### Fixed\n- Copy text keeps line order.' };
const FEED = JSON.stringify({
  schema: 1,
  versions: [
    { version: '1.0.125', date: '2026-12-17', new: ['Not offered yet'], improved: [], fixed: [] },
    { version: '1.0.124', date: '2026-12-16', new: ['Clean up lists System Data.'], improved: [], fixed: [] },
    { version: '1.0.122', date: '2026-12-14', new: [], improved: ['Open-source files'], fixed: [] },
    { version: '1.0.121', date: '2026-12-13', new: ['Already installed'], improved: [], fixed: [] },
  ],
});
const notesBox = app => app.body.all(node => node.classes.has('ok-update-notes'))[0];
const versionsShown = app => notesBox(app).all(node => node.classes.has('ok-whatsnew__version')).map(node => node.children[0].text);

test('the manifest notes show as grouped bullets, never as raw Markdown', async () => {
  const app = load({ feed: true, fetchResult: answer(MARKDOWN) });
  await app.context.checkAppUpdates(true);
  await settle();
  const box = notesBox(app);
  assert.equal(box.getAttribute('aria-label'), 'Release notes');
  assert.doesNotMatch(box.textContent, /###|^- /m);
  assert.deepEqual(box.all(node => node.tag === 'li').map(node => node.text), ['Clean up lists System Data.', 'Copy text keeps line order.']);
  assert.deepEqual(box.all(node => node.classes.has('ok-whatsnew__group')).map(node => node.dataset.kind), ['new', 'fixed']);
  assert.deepEqual(versionsShown(app), ['1.0.124']);
  assert.match(app.body.textContent, /What's new since 1\.0\.121/);
  assert.doesNotMatch(app.body.textContent, /releases/, 'one release needs no count');
  assert.deepEqual(app.labels(), ['Not now', 'Download update']);
});

test('the feed fills in every version since the installed one, once per offered version', async () => {
  let feedCalls = 0;
  const app = load({
    feed: true,
    invoke: command => { if (command === 'release_feed_fetch') { feedCalls += 1; return FEED; } return { state: 'idle' }; },
    fetchResult: answer(MARKDOWN),
  });
  await app.context.checkAppUpdates(true);
  await settle();
  assert.deepEqual(versionsShown(app), ['1.0.124', '1.0.122'], 'the installed version and a newer unoffered one are left out');
  assert.match(app.body.textContent, /What's new since 1\.0\.121/);
  assert.match(app.body.textContent, /2 releases/);
  assert.match(app.body.textContent, /14 Dec 2026/);
  assert.deepEqual(app.labels(), ['Not now', 'Download update']);
  app.context.officekitUpdateShowAvailable(app.info());
  await settle();
  assert.equal(feedCalls, 1, 'showing the view again uses the loaded feed');
  assert.deepEqual(versionsShown(app), ['1.0.124', '1.0.122']);
});

test('a feed that fails, is unreadable or has nothing for this range leaves the manifest notes', async () => {
  for (const reply of [() => { throw 'offline'; }, () => 'not json', () => JSON.stringify({ schema: 1, versions: [] })]) {
    const app = load({ feed: true, invoke: command => (command === 'release_feed_fetch' ? reply() : { state: 'idle' }), fetchResult: answer(MARKDOWN) });
    await app.context.checkAppUpdates(true);
    await settle();
    assert.deepEqual(versionsShown(app), ['1.0.124']);
    assert.match(app.body.textContent, /Copy text keeps line order\./);
  }
});

test('a feed that arrives after the dialog moved on does not redraw it', async () => {
  let release;
  const pending = new Promise(resolve => { release = resolve; });
  const app = load({ feed: true, invoke: command => (command === 'release_feed_fetch' ? pending : { state: 'idle' }), fetchResult: answer(MARKDOWN) });
  await app.context.checkAppUpdates(true);
  app.context.officekitUpdateShowStatus({ state: 'downloading', version: '1.0.124', received: 1, total: 2 });
  release(FEED);
  await settle();
  assert.equal(app.title(), 'Downloading OfficeKit 1.0.124');
});

// Install progress (approved mock update-install-progress, 2026-12-16).
const steps = app => app.body.all(node => node.tag === 'li' && node.dataset.state).map(node => [node.text, node.dataset.state]);
const installing = (step, copied = 0, total = 0) => ({ state: 'installing', version: '1.0.124', step, copied, total });

test('Install and restart returns at once and then shows each step as the shell reports it', async () => {
  let status = { state: 'idle' };
  const app = load({ invoke: command => (command === 'update_download_status' ? status : command === 'dictation_hotkey_status' ? { state: 'idle' } : null), fetchResult: answer(AVAILABLE) });
  await app.context.checkAppUpdates(true);
  status = installing('opening');
  await app.context.installUpdateAndRestart(false);
  assert.ok(app.calls.some(([command, args]) => command === 'update_install_and_restart' && args.fallback === false));
  assert.equal(app.title(), 'Installing OfficeKit 1.0.124');
  assert.equal(app.timers.length, 1, 'it polls while installing');
  assert.deepEqual(app.labels(), [], 'no button while installing');

  status = installing('copying', 150 * 1024 * 1024, 600 * 1024 * 1024);
  await app.context.officekitUpdateRefresh();
  assert.deepEqual(steps(app), [
    ['Opening the update', 'done'], ['Checking it is signed by OfficeKit', 'done'],
    ['Copying the new version', 'now'], ['Closing and reopening OfficeKit', 'todo'],
  ]);
  const bar = app.body.all(node => node.getAttribute('role') === 'progressbar')[0];
  assert.equal(bar.getAttribute('aria-label'), 'Copy progress');
  const list = app.body.all(node => node.tag === 'ol')[0];
  assert.equal(list.children.findIndex(node => node.classes.has('ok-update-steps__progress')), 3, 'the bar sits under the copy step');
  assert.equal(bar.getAttribute('aria-valuenow'), '25');

  status = installing('reopening');
  await app.context.officekitUpdateRefresh();
  assert.equal(app.title(), 'Reopening OfficeKit…');
  assert.match(app.body.textContent, /opens again on 1\.0\.124/);
  assert.equal(app.body.all(node => node.getAttribute('role') === 'progressbar').length, 0);
});

test('a failed install names the step and its reason, keeps the old version and offers Try again', async () => {
  const failed = { state: 'install_failed', version: '1.0.124', step: 'copying', note: 'not enough space', message: 'There is not enough free space to install. Nothing was installed.' };
  const app = load({ invoke: () => failed, fetchResult: answer(AVAILABLE) });
  await app.context.checkAppUpdates(true);
  assert.equal(app.title(), "The update didn't install");
  assert.deepEqual(steps(app), [
    ['Opening the update', 'done'], ['Checking it is signed by OfficeKit', 'done'], ['Copying the new version', 'failed'],
  ]);
  assert.match(app.body.textContent, /not enough space/);
  assert.match(app.body.textContent, /Nothing was installed\./);
  assert.deepEqual(app.labels(), ['Close', 'Try again']);
  const retry = app.body.all(node => node.tag === 'button' && node.text === 'Try again')[0];
  assert.equal(retry.getAttribute('data-officekit-click'), 'installUpdateAndRestart(false)');
  assert.equal(app.timers.length, 0, 'a failed install is not polled');
});

test('the open-installer fallback quits instead of showing install steps', async () => {
  const app = load({ invoke: () => null, fetchResult: answer(AVAILABLE) });
  await app.context.checkAppUpdates(true);
  await app.context.installUpdateAndRestart(true);
  assert.equal(app.timers.length, 0);
  assert.notEqual(app.title(), 'Installing OfficeKit 1.0.124');
});

test('after an install the reopened app says once that it updated, with What\'s new and no Update button', async () => {
  const app = load({ invoke: command => (command === 'update_install_outcome' ? { from: '1.0.121', to: '1.0.124', installed: true } : null) });
  await app.context.officekitShowInstallOutcome();
  const banner = id => app.byId[`update-banner${id}`];
  assert.equal(banner('').hidden, false);
  assert.equal(banner('-title').text, 'Updated to OfficeKit 1.0.124.');
  assert.equal(banner('-detail').text, 'Your data and settings stayed.');
  assert.equal(banner('-open').hidden, true);
  assert.equal(banner('-whatsnew').hidden, false);
  app.context.officekitRenderUpdateBanner();
  assert.equal(banner('').hidden, false, 'the update check does not take the slot back');
  app.context.dismissUpdateBanner();
  assert.equal(banner('').hidden, true);
  assert.equal(banner('-open').hidden, false, 'the slot is the update banner again');
});

const NOTES = {
  schema: 1,
  versions: [
    { version: '1.0.124', date: '2026-12-21', new: ['Keeps your files on this Mac'], improved: [], fixed: [] },
    { version: '1.0.123', date: '2026-12-20', new: ['An older note'], improved: [], fixed: [] },
  ],
};

function whatsNewNodes(app) {
  for (const id of ['whatsnew-dialog', 'whatsnew-list', 'whatsnew-status']) {
    app.byId[id] = new FakeNode(id === 'whatsnew-status' ? 'p' : 'div');
  }
  app.byId['whatsnew-dialog'].className = 'hidden';
}

test('What\'s new on the Updated to banner lists the version just installed', async () => {
  const app = load({
    feed: true,
    invoke: command => {
      if (command === 'update_install_outcome') return { from: '1.0.123', to: '1.0.124', installed: true };
      if (command === 'app_version') return '1.0.124';
      if (command === 'release_feed_fetch') return JSON.stringify(NOTES);
      return null;
    },
  });
  whatsNewNodes(app);
  await app.context.openWhatsNew();
  assert.equal(app.byId['whatsnew-status'].text, "You're up to date.");
  assert.equal(app.byId['whatsnew-list'].children.length, 0, 'before the update banner, the current version is left out');

  await app.context.officekitShowInstallOutcome();
  await app.context.openWhatsNewFromBanner();
  assert.equal(app.byId['whatsnew-dialog'].classes.has('hidden'), false);
  assert.equal(app.byId['whatsnew-status'].text, '');
  const shown = app.byId['whatsnew-list'].all(node => node.classes.has('ok-whatsnew__version')).map(node => node.children[0].text);
  assert.deepEqual(shown, ['1.0.124']);
  assert.match(app.byId['whatsnew-list'].textContent, /Keeps your files on this Mac/);
  assert.doesNotMatch(app.byId['whatsnew-list'].textContent, /An older note/);
});

test('What\'s new on the Updated to banner says when that version has no notes', async () => {
  const olderOnly = { schema: 1, versions: [NOTES.versions[1]] };
  const app = load({
    feed: true,
    invoke: command => {
      if (command === 'update_install_outcome') return { from: '1.0.123', to: '1.0.124', installed: true };
      if (command === 'app_version') return '1.0.124';
      if (command === 'release_feed_fetch') return JSON.stringify(olderOnly);
      return null;
    },
  });
  whatsNewNodes(app);
  await app.context.officekitShowInstallOutcome();
  await app.context.openWhatsNewFromBanner();
  assert.equal(app.byId['whatsnew-status'].text, "Notes for this version aren't available yet.");
  assert.equal(app.byId['whatsnew-list'].children.length, 0);
});

const shownVersions = app => app.byId['whatsnew-list'].all(node => node.classes.has('ok-whatsnew__version')).map(node => node.children[0].text);
const withNewer = versions => ({ schema: 1, versions: [{ version: '1.0.125', date: '2026-12-22', new: ['A newer note'], improved: [], fixed: [] }, ...versions] });

function afterInstall({ installed, version, feed }) {
  const app = load({
    feed: true,
    invoke: command => {
      if (command === 'update_install_outcome') return { from: '1.0.123', to: '1.0.124', installed };
      if (command === 'app_version') return version;
      if (command === 'release_feed_fetch') return JSON.stringify(feed);
      return null;
    },
  });
  whatsNewNodes(app);
  return app;
}

test('What\'s new from Quick controls lists only newer versions, even while the Updated to banner shows', async () => {
  const app = afterInstall({ installed: true, version: '1.0.124', feed: withNewer(NOTES.versions) });
  await app.context.officekitShowInstallOutcome();
  await app.context.openWhatsNew();
  assert.deepEqual(shownVersions(app), ['1.0.125']);
  await app.context.openWhatsNewFromBanner();
  assert.deepEqual(shownVersions(app), ['1.0.125', '1.0.124']);
});

test('after a failed install neither way in lists the version that stayed installed', async () => {
  const app = afterInstall({ installed: false, version: '1.0.123', feed: NOTES });
  await app.context.officekitShowInstallOutcome();
  for (const open of ['openWhatsNew', 'openWhatsNewFromBanner']) {
    await app.context[open]();
    assert.deepEqual(shownVersions(app), ['1.0.124'], open);
  }
});

test('missing notes for the version just installed are named even when a newer version has some', async () => {
  const app = afterInstall({ installed: true, version: '1.0.124', feed: withNewer([NOTES.versions[1]]) });
  await app.context.officekitShowInstallOutcome();
  await app.context.openWhatsNewFromBanner();
  assert.equal(app.byId['whatsnew-status'].text, "Notes for this version aren't available yet.");
  assert.deepEqual(shownVersions(app), ['1.0.125']);
});

test('when the swap failed and the old version reopened, the banner says nothing was changed', async () => {
  const app = load({ invoke: command => (command === 'update_install_outcome' ? { from: '1.0.121', to: '1.0.124', installed: false } : null) });
  await app.context.officekitShowInstallOutcome();
  assert.equal(app.byId['update-banner-title'].text, "The update didn't install.");
  assert.equal(app.byId['update-banner-detail'].text, 'Nothing was changed. OfficeKit 1.0.121 is still installed.');
  assert.equal(app.byId['update-banner-whatsnew'].hidden, true);
});

test('no outcome, or no desktop shell, leaves the banner alone', async () => {
  for (const app of [load({ invoke: () => null }), load()]) {
    await app.context.officekitShowInstallOutcome();
    assert.equal(app.byId['update-banner'].hidden, true);
  }
});

test('plain-prose notes show as wrapped text', async () => {
  const app = load({ feed: true, fetchResult: answer(AVAILABLE) });
  await app.context.checkAppUpdates(true);
  const box = notesBox(app);
  assert.ok(box.classes.has('ok-update-notes--text'));
  assert.equal(box.text, 'Notarized build.');
});
