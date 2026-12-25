import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import vm from 'node:vm';
import { writeAppBundle } from '../scripts/build-app-ui.mjs';

// The app's window is the approved prototype's (plan 2026-12-19-redesign-port-prototype, Task A3).
const root = new URL('..', import.meta.url).pathname;
const html = await readFile(path.join(root, 'index.html'), 'utf8');
const out = await mkdtemp(path.join(os.tmpdir(), 'officekit-app-shell-'));
await writeAppBundle({ root, outDir: out });
const js = await readFile(path.join(out, 'officekit-app.js'), 'utf8');
test.after(() => rm(out, { recursive: true, force: true }));

test('the window loads the redesigned app only: no Font Awesome, no old stylesheet, nothing remote', () => {
  assert.match(html, /<link rel="stylesheet" href="assets\/officekit-app\.css">/);
  assert.match(html, /<script src="assets\/officekit-app\.js"><\/script>/);
  assert.doesNotMatch(html, /fontawesome|fa-solid|officekit\.css"|https?:\/\//i);
  assert.doesNotMatch(html, /<script(?![^>]*\bsrc=)[^>]*>/, 'no inline scripts, so the CSP needs no hashes');
});

test('the top bar holds Home, Files, Tools, Activity and Settings and drags the window; Tools has the group list', async () => {
  const bar = /<header class="tbar" data-tauri-drag-region="deep">([\s\S]*?)<\/header>/.exec(html)[1];
  assert.deepEqual([...bar.matchAll(/data-nav="([a-z]+)"/g)].map(m => m[1]), ['start', 'files', 'tools', 'activity', 'settings']);
  assert.match(bar, /<div class="lights" data-tauri-drag-region="deep">/, 'so does the space around the window buttons');
  assert.match(html, /<div class="path" id="path" data-tauri-drag-region="deep"/, 'and the strip with the page name');
  assert.match(html, /<nav class="side" aria-label="Tool groups">[\s\S]*?<div id="nav"><\/div>/);
  const allowed = JSON.parse(await readFile(path.join(root, 'src-tauri/capabilities/default.json'), 'utf8')).permissions;
  for (const p of ['core:window:allow-start-dragging', 'core:window:allow-internal-toggle-maximize']) assert.ok(allowed.includes(p), p);
});

// Every icon the screens name is drawn from the prototype's own set; none falls back to the dot.
test('every named icon exists in the prototype icon set', () => {
  const set = vm.runInNewContext(`(${/const I=(\{[\s\S]*?\n\});/.exec(js)[1]})`);
  for (const [, more] of js.matchAll(/Object\.assign\(I,(\{[\s\S]*?\n\})\);/g)) Object.assign(set, vm.runInNewContext(`(${more})`));
  const named = new Set([
    ...[...(html + js).matchAll(/data-i="([a-z]+)"/g)].map(m => m[1]),
    ...[...js.matchAll(/\bico\('([a-z]+)'/g)].map(m => m[1]),
    ...Object.values(vm.runInNewContext(`(${/const CAT_ICON=(\{[^\n]*\});/.exec(js)[1]})`)),
    ...Object.values(vm.runInNewContext(`(${/const FA=(\{[^\n]*\});/.exec(js)[1]})`)),
  ]);
  const missing = [...named].filter(name => !Object.hasOwn(set, name));
  assert.deepEqual(missing, []);
});

test('Font Awesome has left the build: no shipped page links it (Phase H moved Quick controls to stroke icons)', async () => {
  const build = await readFile(path.join(root, 'scripts/build-ui-assets.mjs'), 'utf8');
  assert.doesNotMatch(build, /fontawesome|fortawesome/i);
  for (const page of ['quick-controls.html', 'assets/coach-workspace.html', 'assets/meeting-result.html', 'assets/ergonomics-companion.html']) {
    assert.doesNotMatch(await readFile(path.join(root, page), 'utf8'), /fontawesome|fa-solid|class="fa-/, page);
  }
});

test('a page with no inline scripts gets a CSP of script-src self alone', async () => {
  const { syncTauriInlineScriptHashes } = await import('../scripts/build-ui.mjs');
  const { mkdir, writeFile } = await import('node:fs/promises');
  const dir = await mkdtemp(path.join(os.tmpdir(), 'officekit-csp-'));
  await mkdir(path.join(dir, 'src-tauri'));
  await writeFile(path.join(dir, 'src-tauri/tauri.conf.json'), JSON.stringify({ app: { security: { csp: { 'script-src': "'self' 'sha256-old'" } } } }));
  assert.equal(await syncTauriInlineScriptHashes(dir, '<script src="a.js"></script>'), "'self'");
  await rm(dir, { recursive: true, force: true });
});

// The prototype paints 12 px dots centred at (25, 24) in its 48 px .lights row; macOS draws 14 px buttons whose
// centre is (x + 7, y - 2) (Loupe, 2026-12-05). So the real buttons sit where the prototype's do.
test('the native traffic lights sit where the prototype draws them', async () => {
  const tauri = JSON.parse(await readFile(path.join(root, 'src-tauri/tauri.conf.json'), 'utf8'));
  const window = tauri.app.windows[0];
  assert.equal(window.titleBarStyle, 'Overlay');
  assert.deepEqual(window.trafficLightPosition, { x: 18, y: 32 });
  const css = await readFile(path.join(out, 'officekit-app.css'), 'utf8');
  assert.match(css, /\.lights\{height:48px;[^}]*padding-left:8px/);
});

// The ? menu and About show the app's version (the prototype had 1.0.190 written in); bump-version keeps it current.
test('the page carries the app version, and the prototype reads it', async () => {
  const pkg = JSON.parse(await readFile(path.join(root, 'package.json'), 'utf8'));
  assert.match(html, new RegExp(`<meta name="officekit-version" content="${pkg.version.replace(/\./g, '\\.')}">`));
  assert.match(js, /const OKV=document\.querySelector\('meta\[name="officekit-version"\]'\)\.content/);
});

test("the app is silent: only the first-open film may make sound", async () => {
  const { readdir, readFile: read } = await import("node:fs/promises");
  for (const dir of ["ui/proto/", "ui/wire/", "design/prototype-src/proto/"]) {
    for (const name of (await readdir(new URL(`../${dir}`, import.meta.url))).filter((file) => file.endsWith(".js"))) {
      const code = await read(new URL(`../${dir}${name}`, import.meta.url), "utf8");
      assert.doesNotMatch(code, /AudioContext|new Audio\(/, `${dir}${name} makes sound`);
    }
  }
});
