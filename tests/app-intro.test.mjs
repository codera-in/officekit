import assert from 'node:assert/strict';
import fs from 'node:fs';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import vm from 'node:vm';
import { toolsSaid, writeAppBundle } from '../scripts/build-app-ui.mjs';

// The first-open intro: private text breaks up into the tools, then the setup card, in their own page.
const root = new URL('..', import.meta.url).pathname;
const read = f => fs.readFileSync(path.join(root, f), 'utf8');
const ctx = { window: {}, URLSearchParams, JSON, Array, Object, Set };
vm.runInNewContext(read('ui/data/intro.js'), ctx);
const D = ctx.window.OfficeKitIntroData;

test('Home and the intro say how many tools there are, from the catalogue, rounded down to ten', async () => {
  assert.equal(toolsSaid(172), '170+ tools.');
  assert.equal(toolsSaid(170), '170+ tools.');
  assert.equal(toolsSaid(179), '170+ tools.'); // never rounds up
  const count = JSON.parse(read('ui/tools.json')).length, said = toolsSaid(count);
  assert.ok(count >= 160, 'the website counts the same catalogue (170 tools on 2027-01-02)');
  // The intro page is hidden until its script has written the count into it.
  assert.match(read('ui/intro/intro.html'), /<main class="wel" id="wel" hidden>[\s\S]*<span id="wcount"><\/span>/);
  assert.match(read('ui/intro/intro.js'), /\$\('#wcount'\)\.textContent=TOOLS_SAID;/);
  // Home's headline is built from the count, never a typed number (a typed "65+" is how it went stale).
  assert.match(read('ui/look/look.js'), /<h1><span>\$\{TOOLS_SAID\}<\/span><span>Zero uploads\.<\/span><\/h1>/);
  // Both bundles take the catalogue's own length, not a fixed number that happens to round the same.
  assert.equal(read('scripts/build-app-ui.mjs').match(/toolsSaid\(tools\.length\)/g)?.length, 2);
  assert.doesNotMatch(read('ui/look/look.js') + read('ui/intro/intro.html'), /65\+ tools/);
  const out = await mkdtemp(path.join(os.tmpdir(), 'officekit-count-'));
  try {
    await writeAppBundle({ root, outDir: out });
    for (const f of ['officekit-app.js', 'officekit-intro.js'])
      assert.match(await readFile(path.join(out, f), 'utf8'), new RegExp(`const TOOLS_SAID ?= ?"${said.replace(/[.+]/g, '\\$&')}"`), f);
  } finally { await rm(out, { recursive: true, force: true }); }
});

test('it plays once, never under automation, unless the address asks for it', () => {
  assert.equal(D.shouldPlay({ seen: null, webdriver: false, search: '' }), true);
  assert.equal(D.shouldPlay({ seen: 'true', webdriver: false, search: '' }), false);
  assert.equal(D.shouldPlay({ seen: null, webdriver: true, search: '' }), false);
  assert.equal(D.shouldPlay({ seen: 'true', webdriver: true, search: '?intro=auto' }), true);
  assert.equal(D.shouldPlay({ seen: null, webdriver: true, search: '?intro=other' }), false);
  assert.equal(D.SEEN, 'officekit.intro.seen_v1');
});

test('the page runs under the app CSP: external script only, no inline handlers, no remote fonts', () => {
  const html = read('ui/intro/intro.html'), js = read('ui/intro/intro.js') + read('ui/intro/welcome.js') + read('ui/intro/sound.js'), css = read('ui/intro/intro.css');
  const scripts = [...html.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script>/gi)];
  assert.equal(scripts.length, 1);
  assert.match(scripts[0][1], /src="officekit-intro\.js"/);
  assert.equal(scripts[0][2].trim(), '');
  assert.doesNotMatch(html, /\son[a-z]+=|srcdoc|https?:\/\//);
  assert.doesNotMatch(js + css, /fonts\.googleapis|fonts\.gstatic|\bFunction\(|\beval\(/);
});

test('the opening is short: words, bars and tools in under 9 seconds', () => {
  const [W, text] = vm.runInNewContext(`${read('ui/intro/welcome.js')};[WELCOME,WELCOME_TEXT]`);
  assert.ok(.7 + W.cut + W.land + W.hold / 1000 + .5 < 9);
  assert.equal(text.match(/\*\w+\*/g).join(' ').replaceAll('*', ''), 'Your files never leave your Mac');
});
test('the opening has music and no sound effects, and it is on time', () => {
  const page = read('ui/intro/welcome.js') + read('ui/intro/intro.js'), sound = read('ui/intro/sound.js');
  const W = vm.runInNewContext(`${read('ui/intro/welcome.js')};WELCOME`), score = vm.runInNewContext(`${sound.split('const S=')[0]};SCORE`, {});
  assert.deepEqual([...page.matchAll(/\bsound\('(\w+)'/g)].map(m => m[1]).sort(), ['bloom', 'build']); // two parts, nothing else
  assert.ok(score.build.secs > W.wait, 'the first part lasts as long as someone may look under the bars');
  // The window over the whole screen stays (unseen) until the last note is over.
  const ring = +/RING_OUT: Duration = Duration::from_millis\((\d+)\)/.exec(read('src-tauri/src/intro_film.rs'))[1];
  assert.ok(W.land + (W.hold + 450 + ring) / 1000 > score.bloom.secs - .7);
  assert.doesNotMatch(sound, /https?:|\.mp3|\.wav|\.m4a/);
});
test('the welcome page has a place for every tool around its words, whatever the window', () => {
  const places = vm.runInNewContext(`${read('ui/intro/welcome.js')};welcomePlaces`);
  for (const [w, h, mw, mh] of [[1012, 620, 540, 260], [1152, 700, 600, 290], [2400, 1200, 900, 340]]) {
    const { cell, at } = places(107, w, h, mw, mh);
    assert.equal(at.length, 107, `${w}x${h}`); assert.ok(cell > 45);
    for (const [x, y] of at) assert.ok(Math.abs(x - w / 2) >= mw / 2 || Math.abs(y - h / 2) >= mh / 2, 'never over the words');
  }
});
test('the build writes the intro page, its script with the tools’ drawings and the film, and its styles; the page uses the app’s own styles', async () => {
  const out = await mkdtemp(path.join(os.tmpdir(), 'officekit-intro-'));
  try {
    await writeAppBundle({ root, outDir: out });
    assert.equal(await readFile(path.join(out, 'officekit-intro.html'), 'utf8'), read('ui/intro/intro.html'));
    const intro = await readFile(path.join(out, 'officekit-intro.js'), 'utf8');
    assert.ok(intro.endsWith(read('ui/intro/welcome.js') + read('ui/intro/sound.js') + read('ui/intro/intro.js')));
    // Every tool on the welcome page has its drawing and its name.
    const { PICS, NAMES } = vm.runInNewContext(`${intro.slice(0, intro.indexOf(read('ui/intro/welcome.js')))};({PICS,NAMES})`);
    assert.ok(Object.keys(PICS).length >= 65);
    assert.deepEqual(Object.keys(PICS).filter(id => !NAMES[id]), []);
    assert.match(intro, /^const PICS = \{/m);
    new vm.Script(intro);
    assert.match(read('ui/intro/intro.html'), /href="officekit-app\.css"[\s\S]*href="officekit-intro\.css"/);
    const css = await readFile(path.join(out, 'officekit-app.css'), 'utf8');
    assert.match(css, /--font:-apple-system,BlinkMacSystemFont,system-ui,sans-serif/);
    assert.doesNotMatch(css, /@font-face/); // the new look is set in the Mac's own type
    const js = await readFile(path.join(out, 'officekit-app.js'), 'utf8');
    assert.match(js, /window\.OfficeKitIntroData = /);
    assert.match(js, /OfficeKitIntroHost/);
  } finally {
    await rm(out, { recursive: true, force: true });
  }
});
