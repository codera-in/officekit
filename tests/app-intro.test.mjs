import assert from 'node:assert/strict';
import fs from 'node:fs';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import vm from 'node:vm';
import { writeAppBundle } from '../scripts/build-app-ui.mjs';

// The first-open intro: the approved mock (design/mocks/officekit-first-open.html) in its own page.
const root = new URL('..', import.meta.url).pathname;
const read = f => fs.readFileSync(path.join(root, f), 'utf8');
const SCREENS = ['voice', 'mask', 'shot', 'invoice', 'storage'];
const ctx = { window: {}, URLSearchParams, JSON, Array, Object, Set };
vm.runInNewContext(read('ui/data/intro.js'), ctx);
const D = ctx.window.OfficeKitIntroData;
const j = x => JSON.parse(JSON.stringify(x));

test('it plays once, never under automation, unless the address asks for it', () => {
  assert.equal(D.shouldPlay({ seen: null, webdriver: false, search: '' }), true);
  assert.equal(D.shouldPlay({ seen: 'true', webdriver: false, search: '' }), false);
  assert.equal(D.shouldPlay({ seen: null, webdriver: true, search: '' }), false);
  assert.equal(D.shouldPlay({ seen: 'true', webdriver: true, search: '?intro=auto' }), true);
  assert.equal(D.shouldPlay({ seen: null, webdriver: true, search: '?intro=other' }), false);
  assert.equal(D.SEEN, 'officekit.intro.seen_v1');
});

test('picks: only the six known groups, once each; a broken store reads as none', () => {
  assert.deepEqual(j(D.validPicks(['num', 'pdf', 'num', 'x', 7, null])), ['pdf', 'num']);
  assert.deepEqual(j(D.validPicks('pdf')), []);
  assert.deepEqual(j(D.readPicks('["img","voice"]')), ['img', 'voice']);
  assert.deepEqual(j(D.readPicks('{not json')), []);
  assert.deepEqual(j(D.readPicks(null)), []);
});

test('the picks setting lists the six known picks (the intro asks the window for the same list)', () => {
  const list = /const PICKS=(\[[\s\S]*?\]\]\]);/.exec(read('ui/proto/parity-settings.js'));
  assert.ok(list, 'the setting lists its picks');
  const picks = vm.runInNewContext(list[1]).map(p => p[0]);
  assert.equal(picks.length, 6);
  assert.deepEqual(j(D.validPicks(picks)), j(picks));
});

test('the page runs under the app CSP: external script only, no inline handlers, no remote fonts', () => {
  const html = read('ui/intro/intro.html'), js = read('ui/intro/intro.js') + read('ui/intro/sound.js'), css = read('ui/intro/intro.css');
  const scripts = [...html.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script>/gi)];
  assert.equal(scripts.length, 1);
  assert.match(scripts[0][1], /src="officekit-intro\.js"/);
  assert.equal(scripts[0][2].trim(), '');
  assert.doesNotMatch(html, /\son[a-z]+=|srcdoc|https?:\/\//);
  assert.doesNotMatch(js + css, /fonts\.googleapis|fonts\.gstatic|\bFunction\(|\beval\(/);
  // The mock's stand-ins are not part of the app: its click-to-play cover, replay link and ready-made unlock.
  assert.doesNotMatch(html + js, /id="go"|id="replay"|1 of 3 on your license/);
});

test('the film’s screens are inert markup: no scripts, handlers, remote files or real people’s data', () => {
  for (const name of SCREENS) {
    const html = read(`ui/intro/screens/${name}.html`);
    assert.match(html, /^\s*<\w+[^>]*class="win/, name);
    assert.doesNotMatch(html, /<script|<iframe|\son[a-z]+="|https?:\/\/(?!www\.w3\.org)/i, name);
    for (const mail of html.match(/[\w.+-]+@[\w-]+\.[a-z.]+/gi) || []) assert.match(mail, /example/, `${name}: ${mail}`);
  }
});

test('the build writes the intro page, its script with the film’s screens, and its styles; the page uses the app’s own styles', async () => {
  const out = await mkdtemp(path.join(os.tmpdir(), 'officekit-intro-'));
  try {
    await writeAppBundle({ root, outDir: out });
    assert.equal(await readFile(path.join(out, 'officekit-intro.html'), 'utf8'), read('ui/intro/intro.html'));
    const intro = await readFile(path.join(out, 'officekit-intro.js'), 'utf8');
    assert.ok(intro.endsWith(read('ui/intro/sound.js') + read('ui/intro/intro.js')));
    const screens = {}; vm.runInNewContext(`${intro.split('\n')[0]};out.s=SCREENS`, { out: screens });
    assert.deepEqual(Object.keys(screens.s), SCREENS);
    assert.equal(screens.s.voice, read('ui/intro/screens/voice.html'));
    assert.match(read('ui/intro/intro.html'), /href="officekit-app\.css"[\s\S]*href="officekit-intro\.css"/);
    const css = await readFile(path.join(out, 'officekit-app.css'), 'utf8');
    for (const name of ['Instrument Sans', 'Bricolage Grotesque', 'Spline Sans Mono']) assert.match(css, new RegExp(`font-family:'${name}'[^}]*url\\(\\./fonts/`));
    const js = await readFile(path.join(out, 'officekit-app.js'), 'utf8');
    assert.match(js, /window\.OfficeKitIntroData = /);
    assert.match(js, /OfficeKitIntroHost/);
  } finally {
    await rm(out, { recursive: true, force: true });
  }
});
