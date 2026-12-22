import assert from 'node:assert/strict';
import fs from 'node:fs';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import vm from 'node:vm';
import { writeAppBundle } from '../scripts/build-app-ui.mjs';

// The first-open intro: a film drawn on a canvas, then the setup card, in their own page.
const root = new URL('..', import.meta.url).pathname;
const read = f => fs.readFileSync(path.join(root, f), 'utf8');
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
  const html = read('ui/intro/intro.html'), js = read('ui/intro/intro.js') + read('ui/intro/film.js') + read('ui/intro/sound.js'), css = read('ui/intro/intro.css');
  const scripts = [...html.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script>/gi)];
  assert.equal(scripts.length, 1);
  assert.match(scripts[0][1], /src="officekit-intro\.js"/);
  assert.equal(scripts[0][2].trim(), '');
  assert.doesNotMatch(html, /\son[a-z]+=|srcdoc|https?:\/\//);
  assert.doesNotMatch(js + css, /fonts\.googleapis|fonts\.gstatic|\bFunction\(|\beval\(/);
});

// A canvas that only remembers what was drawn: every moment of the film must draw, on any screen, without a browser.
function drawFilm(w, h, times) {
  const said = [], bad = [];
  const g = new Proxy({}, { get: (t, k) => k in t ? t[k] : k === 'measureText' ? s => ({ width: String(s).length * 20 }) : (...a) => {
    if (k === 'fillText') said.push(a[0]);
    if (a.some(x => typeof x === 'number' && !Number.isFinite(x))) bad.push(k);
  } });
  class Image { complete = true; naturalWidth = 360; decode() { return Promise.resolve(); } }
  const c = { Math, Image, encodeURIComponent, innerWidth: w, innerHeight: h, devicePixelRatio: 2, addEventListener() {}, requestAnimationFrame() {}, performance, document: { documentElement: { addEventListener() {} } }, out: {} };
  vm.runInNewContext(`${read('ui/intro/film.js')}\nout.make=makeFilm;`, c);
  const cv = { getContext: () => g }, film = c.out.make(cv, { frame: () => ({ x: 10, y: 10, w: w / 2, h: h / 2 }), dark: () => true, hop() {} });
  for (const t of times(film)) film.draw(t);
  return { film, said, bad, cv };
}
test('every moment of the film draws, on a small, a wide and a very large screen', () => {
  for (const [w, h] of [[900, 600], [2560, 1080], [5120, 2880]]) {
    const { film, said, bad, cv } = drawFilm(w, h, f => Array.from({ length: Math.ceil(f.END * 20) + 1 }, (_, i) => i / 20));
    assert.deepEqual(bad, [], `${w}x${h}`);
    assert.ok(cv.width <= 5120, 'a very large screen is not drawn at twice its size');
    for (const text of ['file.', '5 files, now 1 PDF', 'Paid off']) assert.ok(said.includes(text), text);
    assert.ok(film.OPEN < film.END && film.END > 21 && film.END < 30, 'unhurried, and well inside the 35 seconds the shell allows it');
  }
});
test('the film’s two clocks agree, so its sound stays with the picture; it is never faster than its scenes', () => {
  const [film, scene] = vm.runInNewContext(`${read('ui/intro/film.js')};[filmTime,sceneTime]`);
  let last = -1;
  for (let s = 0; s <= 16; s += .05) { const t = film(s); assert.ok(t > last && t >= s); assert.ok(Math.abs(scene(t) - s) < 1e-6, `${s}`); last = t; }
});
test('the welcome page has a place for every tool around its words, whatever the window', () => {
  const places = vm.runInNewContext(`${read('ui/intro/welcome.js')};welcomePlaces`);
  for (const [w, h, mw, mh] of [[1012, 620, 540, 260], [1152, 700, 600, 290], [2400, 1200, 900, 340]]) {
    const { cell, at } = places(107, w, h, mw, mh);
    assert.equal(at.length, 107, `${w}x${h}`); assert.ok(cell > 45);
    for (const [x, y] of at) assert.ok(Math.abs(x - w / 2) >= mw / 2 || Math.abs(y - h / 2) >= mh / 2, 'never over the words');
  }
});
test('the people and numbers in the film are made up', () => {
  const js = read('ui/intro/film.js');
  for (const mail of js.match(/[\w.+-]+@[\w-]+\.[a-z.]+/gi) || []) assert.match(mail, /\.example$/);
  assert.doesNotMatch(js, /https?:\/\/(?!www\.w3\.org)/);
});

test('the build writes the intro page, its script with the tools’ drawings and the film, and its styles; the page uses the app’s own styles', async () => {
  const out = await mkdtemp(path.join(os.tmpdir(), 'officekit-intro-'));
  try {
    await writeAppBundle({ root, outDir: out });
    assert.equal(await readFile(path.join(out, 'officekit-intro.html'), 'utf8'), read('ui/intro/intro.html'));
    const intro = await readFile(path.join(out, 'officekit-intro.js'), 'utf8');
    assert.ok(intro.endsWith(read('ui/intro/film.js') + read('ui/intro/welcome.js') + read('ui/intro/sound.js') + read('ui/intro/intro.js')));
    // Every tool on the welcome page has its drawing and its name.
    const { PICS, NAMES } = vm.runInNewContext(`${intro.slice(0, intro.indexOf(read('ui/intro/film.js')))};({PICS,NAMES})`);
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
