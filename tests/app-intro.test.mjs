import assert from 'node:assert/strict';
import fs from 'node:fs';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import vm from 'node:vm';
import { writeAppBundle } from '../scripts/build-app-ui.mjs';

// Phase J (plan 2026-12-20-redesign-phase-j-intro-ship): the first-open intro, the approved mock in its own page.
const root = new URL('..', import.meta.url).pathname;
const read = f => fs.readFileSync(path.join(root, f), 'utf8');
const mock = read('design/mocks/officekit-first-open.html');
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

test('the picked groups come first in the sidebar, the rest keep their order', () => {
  const cats = ['PDF & Documents', 'Images', 'Audio & video', 'File Utilities', 'Storage & Cleanup', 'Privacy & Security', 'Calculators', 'Unit Converters', 'Developer & network'];
  assert.deepEqual(j(D.orderCategories(cats, [])), cats);
  assert.deepEqual(j(D.orderCategories(cats, ['privacy', 'files'])).slice(0, 4), ['File Utilities', 'Storage & Cleanup', 'Privacy & Security', 'PDF & Documents']);
  // A group whose categories aren't in the catalogue changes nothing; nothing is lost or repeated.
  const out = D.orderCategories(cats, ['num', 'voice']);
  assert.deepEqual(j(out).slice(0, 4), ['Audio & video', 'Calculators', 'Unit Converters', 'PDF & Documents']);
  assert.equal(new Set(out).size, cats.length);
});

test('the page runs under the app CSP: external script only, no inline handlers, no remote fonts', () => {
  const html = read('ui/intro/intro.html'), js = read('ui/intro/intro.js'), css = read('ui/intro/intro.css');
  const scripts = [...html.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script>/gi)];
  assert.equal(scripts.length, 1);
  assert.match(scripts[0][1], /src="officekit-intro\.js"/);
  assert.equal(scripts[0][2].trim(), '');
  assert.doesNotMatch(html, /\son[a-z]+=|srcdoc|https?:\/\//);
  assert.doesNotMatch(js + css, /fonts\.googleapis|fonts\.gstatic|\bFunction\(|\beval\(/);
  // The mock's Dock, desktop and fake app window are not part of the app; its fake unlock outcomes are gone.
  assert.doesNotMatch(html, /id="okapp"|class="desk"|id="appwin"|id="replay"/);
  assert.doesNotMatch(js, /OK1'\)|includes\('OFF'\)|includes\('FULL'\)/);
});

test('every style rule is the mock\'s, apart from the marked app block', () => {
  const [mine, app] = read('ui/intro/intro.css').split('/* ── The app (not in the mock)');
  assert.ok(app, 'the app block is marked');
  for (const line of mine.split('\n').slice(1)) if (line.trim()) assert.ok(mock.includes(line), `not in the mock: ${line.slice(0, 80)}`);
  // The mock's markup for the opening and the steps, unchanged but for the Buy link's inline handler.
  const html = read('ui/intro/intro.html');
  for (const id of ['story', 'lbar', 'qres', 'skipi', 'snd', 'stage', 'picks', 'keyart', 'act', 'em', 'lk', 'amsg', 'alt', 'bigkeys', 'keyline', 'skip', 'next']) {
    assert.match(html, new RegExp(`id="${id}"`), id);
  }
  for (const h of ['What do you work with most?', 'Unlock OfficeKit', 'One shortcut opens everything']) assert.ok(html.includes(h) && mock.includes(h), h);
});

test('the build writes the intro page, its script and its styles with the bundled fonts', async () => {
  const out = await mkdtemp(path.join(os.tmpdir(), 'officekit-intro-'));
  try {
    await writeAppBundle({ root, outDir: out });
    assert.equal(await readFile(path.join(out, 'officekit-intro.html'), 'utf8'), read('ui/intro/intro.html'));
    assert.equal(await readFile(path.join(out, 'officekit-intro.js'), 'utf8'), read('ui/intro/intro.js'));
    const css = await readFile(path.join(out, 'officekit-intro.css'), 'utf8');
    for (const name of ['Instrument Sans', 'Bricolage Grotesque', 'Spline Sans Mono']) assert.match(css, new RegExp(`font-family:'${name}'[^}]*url\\(\\./fonts/`));
    const js = await readFile(path.join(out, 'officekit-app.js'), 'utf8');
    assert.match(js, /window\.OfficeKitIntroData = /);
    assert.match(js, /OfficeKitIntroHost/);
  } finally {
    await rm(out, { recursive: true, force: true });
  }
});
