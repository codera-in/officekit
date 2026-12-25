import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';
import vm from 'node:vm';

// Three things 1.0.190's Media Toolkit had that the redesigned page got back on 2026-12-25, each as its approved mock
// shows it (owner approval, 2026-12-25; mocks `media-clipboard-monitoring`, `media-finder-quick-action`,
// `media-open-result`): "Prepare every picture I copy", the Finder Quick Action's switch, and "After saving".
// The page is ui/wire/media.js, one closure inside the bundle's start-up, so each part tested here is cut out of that
// file by name and run with a stubbed shell. A part that is renamed or moved fails its cut by name.
const read = path => fs.readFileSync(new URL(`../${path}`, import.meta.url), 'utf8');
const wire = read('ui/wire/media.js');
const cut = (pattern, what) => { const found = wire.match(pattern)?.[0]; assert.ok(found, `${what} is in ui/wire/media.js`); return found; };
const fn = name => cut(new RegExp(`\\n  (?:async )?function ${name}\\([^)]*\\)\\{[\\s\\S]*?\\n  \\}`), name);
const plain = x => JSON.parse(JSON.stringify(x));

const mediaWindow = {};
vm.runInNewContext(read('ui/data/media.js'), { window: mediaWindow });
const M = mediaWindow.OfficeKitMedia;

/* ── Prepare every picture I copy ── */
const MON_KEY = 'officekit.media.clipboardAutomation';
// The whole monitoring block on a stubbed Mac. `world` is what the Mac answers; the arrays are what the page did.
function monitor({ stored = 'true', licensed = true, native = true } = {}) {
  const store = new Map(stored === null ? [] : [[MON_KEY, stored]]);
  const world = { rev: 1, owns: false, file: null, hidden: false, licensed, revisionError: null, readError: null, prepareError: null, result: { outputBytes: 610000, outputName: 'pasted-screenshot_prepared.png' }, draws: 0, hotkeyBusy: false };
  const did = { calls: [], toasts: [], alerts: [], said: [], timers: [], cleared: [], prepared: [], reads: 0 };
  const block = cut(/\n  \/\* ── every copied picture[\s\S]*?\n  async function setMonitor\(on\)\{[\s\S]*?\n  \}/, 'the monitoring block');
  const page = vm.runInNewContext(`(() => { ${block}\nreturn { MON, monOn, monStop, monSync, monCheck, setMonitor, monRowHTML }; })()`, {
    M, Number, Promise, Error, String,
    get hotkeyBusy() { return world.hotkeyBusy; },
    localStorage: { getItem: key => (store.has(key) ? store.get(key) : null), setItem: (key, value) => { store.set(key, String(value)); } },
    setInterval: (run, ms) => { did.timers.push({ run, ms }); return did.timers.length; },
    clearInterval: id => { if (id) did.cleared.push(id); },
    nativeInvoke: () => (native ? async command => {
      did.calls.push(command);
      if (command === 'capture_bar_owns_clipboard') return world.owns;
      if (command === 'media_clipboard_revision') { if (world.revisionError) throw world.revisionError; return world.rev; }
      throw Error(`unexpected ${command}`);
    } : null),
    unlocked: () => world.licensed,
    document: { get hidden() { return world.hidden; } },
    NB: { clipboardImage: { read: async () => { did.reads += 1; if (world.readError) throw world.readError; return world.file; } } },
    // Preparing writes the new picture to the clipboard, which counts as one more change.
    prepareClipboardImage: async (file, watched) => { did.prepared.push([file.name, watched]); if (world.prepareError) throw world.prepareError; world.rev += 1; return world.result; },
    toast: text => did.toasts.push(text),
    window: { OfficeKitToastError: text => did.alerts.push(text) },
    autoSay: (text, bad = false) => did.said.push([text, bad]),
    R: { tab: 'Automations', draw: () => { world.draws += 1; } }, here: () => true, v0busy: () => false,
  });
  return { ...page, world, did, store };
}
const picture = { name: 'pasted-screenshot.png', size: 2400000 };

test('while the switch is off nothing is asked of the Mac: no timer at start-up, and a look that still fires stops itself', async () => {
  for (const stored of [null, 'false']) {
    const off = monitor({ stored });
    off.monSync();
    assert.equal(off.did.timers.length, 0, 'no timer is started');
    off.world.file = picture; off.world.rev = 9;
    await off.monCheck();
    assert.deepEqual([off.did.calls, off.did.reads, off.did.prepared], [[], 0, []], 'neither the change count nor the clipboard is read');
  }
  // On, but without an active licence or outside the desktop app: the same.
  for (const options of [{ licensed: false }, { native: false }]) {
    const idle = monitor(options);
    idle.monSync();
    assert.equal(idle.did.timers.length, 0);
    await idle.monCheck();
    assert.deepEqual([idle.did.calls, idle.did.reads], [[], 0]);
  }
});

test('the look runs every 0.8 s; the first one only notes where the clipboard is, and a new picture is prepared once and said in a toast', async () => {
  const on = monitor();
  on.monSync(); on.monSync();
  assert.deepEqual(on.did.timers.map(t => t.ms), [800], 'one timer, however often it is asked for');

  on.world.file = picture;
  await on.monCheck();
  assert.deepEqual([on.did.reads, on.did.prepared], [0, []], 'the picture that was there before the first look is left alone');
  await on.monCheck();
  assert.equal(on.did.reads, 0, 'nothing changed, nothing read');

  on.world.rev += 1; // a picture is copied
  await on.monCheck();
  assert.deepEqual(on.did.prepared, [['pasted-screenshot.png', true]]);
  assert.deepEqual(on.did.toasts, ['Copied picture prepared · 2.4 MB → 610.0 KB. Ready to paste.']);
  await on.monCheck();
  assert.equal(on.did.prepared.length, 1, 'the prepared picture it put on the clipboard is not prepared again');
  assert.deepEqual(on.did.alerts, []);
});

test('copied text is never prepared and nothing is said; a picture that cannot be prepared is said in the alert toast', async () => {
  const on = monitor();
  await on.monCheck();
  on.world.rev += 1; on.world.file = null; // text
  await on.monCheck();
  on.world.rev += 1; on.world.readError = Error('Clipboard image access failed. Choose an image file or press ⌘/Ctrl+V to paste.');
  await on.monCheck();
  assert.deepEqual([on.did.prepared, on.did.toasts, on.did.alerts], [[], [], []]);

  on.world.readError = null; on.world.file = picture; on.world.rev += 1;
  on.world.prepareError = Error('The pinned media pipeline is unavailable or has unsupported steps.');
  await on.monCheck();
  assert.deepEqual(on.did.alerts, ['The pinned media pipeline is unavailable or has unsupported steps.']);
  assert.equal(on.monOn(), true, 'one picture that failed does not turn the switch off');
  // A job that says the clipboard held no readable image is not the app failing.
  on.world.rev += 1; on.world.prepareError = Error('The clipboard does not contain a readable image.');
  await on.monCheck();
  assert.equal(on.did.alerts.length, 1);
});

test('“Skip the next picture” leaves one copied picture as it is, and copied text does not use it up', async () => {
  const on = monitor();
  await on.monCheck();
  on.MON.skip = true;
  on.world.rev += 1; on.world.file = null; // text first
  await on.monCheck();
  assert.equal(on.MON.skip, true);
  on.world.rev += 1; on.world.file = picture;
  await on.monCheck();
  assert.deepEqual([on.MON.skip, on.did.prepared, on.did.toasts], [false, [], []], 'that picture stays untouched');
  assert.equal(on.world.draws, 1, 'the row goes back to its usual line');
  on.world.rev += 1;
  await on.monCheck();
  assert.equal(on.did.prepared.length, 1, 'the one after it is prepared');
});

test('monitoring stands aside while the capture bar takes copied pictures, and while the window is hidden or ⌃⇧C is at work', async () => {
  const on = monitor();
  await on.monCheck();
  on.world.owns = true; on.world.rev += 1; on.world.file = picture;
  await on.monCheck();
  assert.deepEqual([on.MON.wait, on.did.reads, on.world.draws], [true, 0, 1], 'the row says it is waiting; the clipboard is not read');
  assert.equal(on.did.calls.filter(c => c === 'media_clipboard_revision').length, 1, 'the change count is not asked for either');
  on.world.owns = false;
  await on.monCheck();
  assert.deepEqual([on.MON.wait, on.did.prepared, on.world.draws], [false, [], 2], 'what was copied for the capture bar is not prepared afterwards');
  on.world.rev += 1;
  await on.monCheck();
  assert.equal(on.did.prepared.length, 1);

  for (const key of ['hidden', 'hotkeyBusy']) {
    const quiet = monitor();
    quiet.world[key] = true;
    await quiet.monCheck();
    assert.deepEqual(quiet.did.calls, [], key);
  }
});

test('a Mac that cannot report clipboard changes turns the switch off, says why in the row and shows the alert once; a missing licence only stops the timer', async () => {
  const on = monitor();
  on.monSync();
  on.world.revisionError = 'Clipboard automation is supported on macOS in this build.';
  await on.monCheck();
  assert.equal(on.store.get(MON_KEY), 'false');
  assert.deepEqual(on.did.cleared, [1]);
  assert.equal(on.MON.bad, 'This Mac did not let OfficeKit see when the clipboard changes.');
  assert.deepEqual(on.did.alerts, ['Copied pictures can’t be watched on this Mac.']);
  assert.match(on.monRowHTML(), /<span class="fi-bad">This Mac did not let OfficeKit see when the clipboard changes\.<\/span>/);
  assert.match(on.monRowHTML(), /aria-checked="false"/);
  await on.monCheck();
  assert.equal(on.did.alerts.length, 1, 'it is off, so it is not asked or said again');

  const refused = monitor();
  refused.monSync();
  refused.world.revisionError = 'license_required';
  await refused.monCheck();
  assert.deepEqual([refused.store.get(MON_KEY), refused.did.cleared, refused.did.alerts, refused.MON.bad], ['true', [1], [], '']);

  const lapsed = monitor();
  lapsed.monSync();
  lapsed.world.licensed = false;
  await lapsed.monCheck();
  assert.deepEqual([lapsed.did.cleared, lapsed.did.calls], [[1], []], 'the timer stops and the Mac is not asked');
  lapsed.world.licensed = true;
  lapsed.monSync();
  assert.equal(lapsed.did.timers.length, 2, 'it starts again when the licence is active');
});

test('the switch asks the Mac first, keeps the choice on this Mac and says it once in the status line', async () => {
  const page = monitor({ stored: null });
  page.world.rev = 41;
  await page.setMonitor(true);
  assert.equal(page.store.get(MON_KEY), 'true');
  assert.deepEqual(page.did.timers.map(t => t.ms), [800]);
  assert.equal(page.MON.rev, 41, 'what is on the clipboard now is not prepared');
  assert.deepEqual(page.did.said, [['Watching for copied pictures. Copied text is never read.', false]]);

  page.MON.skip = true;
  await page.setMonitor(false);
  assert.equal(page.store.get(MON_KEY), 'false');
  assert.deepEqual(page.did.cleared, [1]);
  assert.deepEqual([page.MON.skip, page.MON.rev], [false, null]);
  assert.deepEqual(page.did.said.at(-1), ['Copied pictures are no longer watched.', false]);

  const cannot = monitor({ stored: null });
  cannot.world.revisionError = Error('unavailable');
  await cannot.setMonitor(true);
  assert.deepEqual([cannot.store.get(MON_KEY), cannot.did.timers.length, cannot.did.alerts], ['false', 0, ['Copied pictures can’t be watched on this Mac.']]);

  const browser = monitor({ stored: null, native: false });
  await browser.setMonitor(true);
  assert.deepEqual([browser.store.has(MON_KEY), browser.did.said], [false, [['Turn this on in the OfficeKit desktop app.', true]]]);
});

test('the row says what the switch does, and the skip link shows only while it is on', () => {
  const off = monitor({ stored: 'false' }), on = monitor();
  const usual = 'Each copied picture is replaced by the prepared one, ready to paste. Text is never read. Works while OfficeKit is open.';
  assert.match(off.monRowHTML(), /<b>Prepare every picture I copy<\/b>/);
  assert.ok(off.monRowHTML().includes(`<span>${usual}</span>`));
  assert.doesNotMatch(off.monRowHTML(), /Skip the next picture/);
  assert.match(off.monRowHTML(), /<span class="pg-swc" role="switch" tabindex="0" data-fk="monitor" data-v="on" aria-label="Prepare every picture I copy" aria-checked="false">/);

  assert.ok(on.monRowHTML().includes(`<span>${usual} <a class="link" data-fi="skipnext">Skip the next picture</a></span>`));
  assert.match(on.monRowHTML(), /data-v="off" aria-label="Prepare every picture I copy" aria-checked="true"/);
  on.MON.skip = true;
  assert.ok(on.monRowHTML().includes('<span>The next picture you copy is left as it is. After that one, pictures are prepared again.</span>'));
  assert.doesNotMatch(on.monRowHTML(), /data-fi="skipnext"/);
  on.MON.wait = true;
  assert.ok(on.monRowHTML().includes('<span>Waiting: copied pictures go to the capture bar while it is on.</span>'));
});

test('a picture prepared for monitoring is not put on the clipboard once the switch has been turned off', async () => {
  const run = async (watched, on) => {
    const written = [];
    const prepare = vm.runInNewContext(`(() => { ${fn('prepareClipboardImage')}\nreturn prepareClipboardImage; })()`, {
      Error, Promise, FormData, encodeURIComponent, setTimeout: resolve => resolve(),
      clipboardPipeline: async () => null, monOn: () => on,
      json: (path, body) => ({ method: 'POST', body: JSON.stringify(body) }),
      api: async path => ({ json: async () => (path === '/api/media-image-stagings' ? { stagingId: 's1' } : path === '/api/media-jobs' ? { id: 'j1' } : { state: 'ready', items: [{ state: 'ready', artifactId: 'a1', outputName: 'x.png' }] }), blob: async () => ({ size: 10 }) }),
      NB: { clipboardImage: { write: async blob => { written.push(blob); } } },
      window: { fetch: async () => ({ ok: true }) }, OfficeKitApi: { url: path => path },
    });
    return [plain(await prepare(new File(['png'], 'c.png', { type: 'image/png' }), watched) ?? null), written.length];
  };
  assert.deepEqual(await run(true, false), [null, 0]);
  assert.deepEqual(await run(true, true), [{ outputBytes: 10, outputName: 'x.png' }, 1]);
  assert.deepEqual(await run(undefined, false), [{ outputBytes: 10, outputName: 'x.png' }, 1], '⌃⇧C still writes: it was pressed');
});

test('the switch is in the copied-picture card under ⌃⇧C, goes through the licence, and one “What to do” serves both', () => {
  const auto = fn('autoHTML');
  const card = auto.slice(auto.indexOf('<h2>The picture you just copied</h2>'), auto.indexOf('${pipesHTML()}'));
  assert.ok(card.indexOf('Press ⌃⇧C to prepare it') < card.indexOf('${monRowHTML()}') && card.indexOf('${monRowHTML()}') < card.indexOf('<span>What to do</span>'));
  assert.equal(card.match(/data-fk="clip"/g).length, 1);
  assert.match(wire, /if\(g==='monitor'\)\{ if\(askPaid\(spec\)\) setMonitor\(val==='on'\); return; \}/);
  assert.match(wire, /skipnext:\(\)=>\{ if\(monOn\(\)\) MON\.skip=true; \}/);
});

/* ── In Finder's right-click menu ── */
// The Finder block on a stubbed Mac: `world.state` is what Finder has, the errors are what a command answers.
function finder({ state = 'not-installed', licensed = true, native = true, known } = {}) {
  const world = { state, statusError: null, installError: null, removeError: null, draws: 0 };
  const did = { calls: [], said: [], alerts: [] };
  const AU = { finder: known, finderBusy: false, finderErr: '' };
  const block = cut(/\n  \/\* ── Finder's right-click menu[\s\S]*?\n  async function setFinder\(on\)\{[\s\S]*?\n  \}/, 'the Finder block');
  const page = vm.runInNewContext(`(() => { ${block}\nreturn { finderLoad, setFinder, finderHTML }; })()`, {
    AU, Error, Promise,
    nativeInvoke: () => (native ? async command => {
      did.calls.push(command);
      if (command === 'media_finder_action_status') { if (world.statusError) throw world.statusError; return world.state; }
      if (command === 'media_finder_action_install') { if (world.installError) throw world.installError; world.state = 'installed'; return 'installed'; }
      if (command === 'media_finder_action_remove') { if (world.removeError) throw world.removeError; world.state = 'not-installed'; return 'not-installed'; }
      throw Error(`unexpected ${command}`);
    } : null),
    unlocked: () => licensed, here: () => true,
    R: { draw: () => { world.draws += 1; } },
    autoSay: (text, bad = false, ok = false) => did.said.push([text, bad, ok]),
    window: { OfficeKitToastError: text => did.alerts.push(text) },
  });
  return { ...page, AU, world, did };
}
const FINDER_LINE = '<span>Select pictures in Finder, right-click and choose Quick Actions. A smaller, numbered copy is saved beside each one.</span>';
const finderSwitch = (checked, dim) => `<span class="pg-swc" role="switch" tabindex="0" data-fk="finder" data-v="${checked ? 'off' : 'on'}" aria-label="Optimize Image with OfficeKit in Finder" aria-checked="${checked}"${dim ? ' aria-disabled="true"' : ''}>`;

test('Finder: the state is read from the Mac, once per opening, and never without a licence', async () => {
  const off = finder();
  const reading = off.finderLoad();
  assert.equal(off.AU.finderBusy, true, 'the switch is dimmed while the state is read');
  assert.ok(off.finderHTML().includes(finderSwitch(false, true)));
  await reading;
  assert.deepEqual([off.AU.finder, off.AU.finderBusy, off.did.calls], ['off', false, ['media_finder_action_status']]);
  assert.ok(off.finderHTML().includes(finderSwitch(false, false)) && off.finderHTML().includes(FINDER_LINE));
  assert.match(off.finderHTML(), /^<div class="card mt-ac"><h2>In Finder’s right-click menu<\/h2><div class="mt-wrow"><div class="fn"><b>Optimize Image with OfficeKit<\/b>/);

  const on = finder({ state: 'installed' });
  await on.finderLoad();
  assert.equal(on.AU.finder, 'on');
  assert.ok(on.finderHTML().includes(finderSwitch(true, false)));
  assert.deepEqual(on.did.said, [], 'on a later visit the switch is simply on; nothing is said');

  for (const options of [{ licensed: false }, { native: false }]) {
    const idle = finder(options);
    await idle.finderLoad();
    assert.deepEqual([idle.AU.finder, idle.did.calls], [undefined, []]);
    assert.ok(idle.finderHTML().includes(finderSwitch(false, false)), 'the switch is there, and asks for a key or the desktop app when pressed');
  }
});

test('Finder: another Quick Action with the name dims the switch and says so in the row; off a Mac the card is not drawn', async () => {
  const taken = finder();
  taken.world.statusError = 'A different Finder Quick Action already uses the OfficeKit name';
  await taken.finderLoad();
  assert.equal(taken.AU.finder, 'taken');
  assert.ok(taken.finderHTML().includes('<span class="fi-bad">Finder already has a different Quick Action with this name. OfficeKit will not replace one it did not add; remove it in Finder first.</span>'));
  assert.ok(taken.finderHTML().includes(finderSwitch(false, true)));
  assert.deepEqual(taken.did.alerts, [], 'found on opening, so it is said in the row and not in a toast');
  await taken.setFinder(true);
  assert.deepEqual(taken.did.calls, ['media_finder_action_status'], 'nothing is installed over it');

  const windows = finder();
  windows.world.statusError = 'Finder Quick Actions are supported on macOS in this build';
  await windows.finderLoad();
  assert.deepEqual([windows.AU.finder, windows.finderHTML()], ['none', '']);

  const unread = finder();
  unread.world.statusError = Error('Finder Quick Action location is unavailable');
  await unread.finderLoad();
  assert.equal(unread.AU.finder, 'unread');
  assert.ok(unread.finderHTML().includes('<span class="fi-bad">OfficeKit could not see whether this is in Finder. Open Automatic again to try once more.</span>'));
  assert.ok(unread.finderHTML().includes(finderSwitch(false, true)));
});

test('Finder: on adds the Quick Action and off removes it, each said once in the status line', async () => {
  const page = finder({ known: 'off' });
  await page.setFinder(true);
  assert.deepEqual(page.did.calls, ['media_finder_action_install', 'media_finder_action_status']);
  assert.deepEqual([page.AU.finder, page.AU.finderBusy], ['on', false]);
  assert.deepEqual(page.did.said.at(-1), ['Added to Finder. Right-click a picture, then Quick Actions › Optimize Image with OfficeKit.', false, true]);

  await page.setFinder(false);
  assert.deepEqual(page.did.calls.slice(2), ['media_finder_action_remove', 'media_finder_action_status']);
  assert.equal(page.AU.finder, 'off');
  assert.deepEqual(page.did.said.at(-1), ['Removed from Finder. Your pictures and their copies stay where they are.', false, false]);
  assert.deepEqual(page.did.alerts, []);

  // Pressed before the state was read (the page opened on this tab): it is read first.
  const early = finder();
  await early.setFinder(true);
  assert.deepEqual(early.did.calls, ['media_finder_action_status', 'media_finder_action_install', 'media_finder_action_status']);

  const browser = finder({ native: false });
  await browser.setFinder(true);
  assert.deepEqual(browser.did.said, [['Turn this on in the OfficeKit desktop app.', true, false]]);
});

test('Finder: a change that fails puts the switch back, says why under its name and shows the alert once; the next try clears the line', async () => {
  const page = finder({ known: 'off' });
  page.world.installError = 'The Finder Quick Action could not be installed';
  await page.setFinder(true);
  assert.equal(page.AU.finder, 'off');
  assert.equal(page.AU.finderErr, 'It could not be added to Finder. Turn it on to try again.');
  assert.ok(page.finderHTML().includes('<span class="fi-bad">It could not be added to Finder. Turn it on to try again.</span>'));
  assert.ok(page.finderHTML().includes(finderSwitch(false, false)));
  assert.deepEqual(page.did.alerts, ['The Finder Quick Action could not be installed.']);
  assert.deepEqual(page.did.said.at(-1), ['', false, false], 'the status line does not carry the error');

  page.world.installError = null;
  await page.setFinder(true);
  assert.deepEqual([page.AU.finder, page.AU.finderErr, page.did.alerts.length], ['on', '', 1]);
  assert.ok(page.finderHTML().includes(FINDER_LINE));

  page.world.removeError = Error('The Finder Quick Action could not be removed');
  await page.setFinder(false);
  assert.deepEqual([page.AU.finder, page.AU.finderErr], ['on', 'It could not be removed from Finder. Turn it off to try again.']);
  assert.equal(page.did.alerts.at(-1), 'The Finder Quick Action could not be removed.');

  // An error with no words still says something.
  const silent = finder({ known: 'off' });
  silent.world.installError = {};
  await silent.setFinder(true);
  assert.deepEqual(silent.did.alerts, ['The Finder Quick Action could not be installed.']);
});

test('Finder: the card follows the copied-picture card, is read with the tab, and its switch goes through the licence', () => {
  const auto = fn('autoHTML');
  assert.ok(auto.indexOf('<h2>The picture you just copied</h2>') < auto.indexOf('${finderHTML()}') && auto.indexOf('${finderHTML()}') < auto.indexOf('${pipesHTML()}'));
  assert.match(fn('autoLoad'), /const finder=finderLoad\(\);[\s\S]*await finder;/);
  assert.match(wire, /if\(g==='finder'\)\{ if\(askPaid\(spec\)\) setFinder\(val==='on'\); return; \}/);
  assert.doesNotMatch(fn('autoHTML'), /Refresh|Install Quick Action|Remove Quick Action/);
});
