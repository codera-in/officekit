import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import vm from 'node:vm';
import { writeAppBundle } from '../scripts/build-app-ui.mjs';

// The approved prototype is the app's front end (plan 2026-12-19-redesign-port-prototype, Task A1).
const root = new URL('..', import.meta.url).pathname;
const out = await mkdtemp(path.join(os.tmpdir(), 'officekit-app-ui-'));
await writeAppBundle({ root, outDir: out });
const js = await readFile(path.join(out, 'officekit-app.js'), 'utf8');
const css = await readFile(path.join(out, 'officekit-app.css'), 'utf8');
const body = await readFile(path.join(root, 'index.html'), 'utf8');
const fixtureOut = await mkdtemp(path.join(os.tmpdir(), 'officekit-app-ui-fixture-'));
await writeAppBundle({ root, outDir: fixtureOut, fixture: true });
const fixtureJs = await readFile(path.join(fixtureOut, 'officekit-app.js'), 'utf8');
test.after(() => Promise.all([out, fixtureOut].map(dir => rm(dir, { recursive: true, force: true }))));

// The data source a bundle picks when a page outside the app asks for the prototype's sample data.
function sourceFor(bundle, search) {
  const window = { location: { protocol: 'http:', hostname: '127.0.0.1', search }, fetch: async () => ({}) };
  const sandbox = { window, document: { addEventListener() {} }, URL, URLSearchParams, Headers, Request };
  vm.runInNewContext(`${bundle}; this.data = window.OfficeKitData;`, sandbox);
  return sandbox.data.source;
}

test('the bundle runs under the app CSP: no eval, no inline handlers, no remote fonts', () => {
  assert.doesNotMatch(js, /\bFunction\(|\beval\(/);
  assert.doesNotMatch(js + body, /\son[a-z]+="/);
  assert.doesNotMatch(js + css + body, /fonts\.googleapis|fonts\.gstatic/);
});

// Global Constraint (plan 2026-12-19-redesign-port-prototype; Phase J): a shipped build never shows fixture data, and
// the prototype's review harness is not in it. Only the test-only fixture build (served under /fixture/ to the parity
// and motion specs) has either.
test('the shipped bundle has no way into the sample data, whatever the address asks', () => {
  assert.equal(sourceFor(js, '?fixture=prototype'), 'real');
  assert.equal(sourceFor(js, ''), 'real');
  assert.match(js, /const fixture = false;/);
  assert.doesNotMatch(js, /get\('fixture'\)/);
  // The fixture build still answers the parity tests.
  assert.equal(sourceFor(fixtureJs, '?fixture=prototype'), 'fixture');
  assert.equal(sourceFor(fixtureJs, ''), 'real');
});

// Hide personal details reviews and saves through HIDE.source. Its sample source (a canned invoice, and a "sample"
// blob saved as the copy) is in the fixture build only: the shipped page has no source until ui/wire/privacy.js sets
// the engine's, so a wiring failure can never leave it working on the sample.
test('the shipped bundle cannot reach the sample source of Hide personal details', async () => {
  const sample = await readFile(path.join(root, 'ui/look/hide-sample.js'), 'utf8');
  assert.match(sample, /^HIDE\.source=HIDE_SAMPLE;$/m);
  assert.doesNotMatch(js, /HIDE_SAMPLE|HIDE_INVOICE|HarbourPrintWorks|invoice-2214|new Blob\(\['sample'\]/);
  assert.match(js, /^const HIDE=\{source:null,/m, 'the page starts with no source');
  assert.equal(js.split('HIDE.source=').length - 1, 1, 'one place sets the source');
  assert.match(js, /\n  HIDE\.source=\{\n    async review\(file,signal\)\{ return reviewOf\(await PV\.readResponse\(await window\.fetch\(OfficeKitApi\.url\('\/api\/privacy\/pii\/review'\)/, 'and it is the engine\'s');
  // The parity tests still get the sample.
  assert.match(fixtureJs, /\nHIDE\.source=HIDE_SAMPLE;\n/);
  assert.match(fixtureJs, /new Blob\(\['sample'\]/);
});

// Settings › Windows draws from WN. Its sample (made-up choices, and a save that only says it saved) is in the fixture
// build only: the shipped page has nothing to show or save until ui/wire/settings.js gives it this Mac's.
test('the shipped bundle cannot reach the sample settings of Settings › Windows', () => {
  assert.doesNotMatch(js, /wnSampleKeys|com\.apple\.FinalCut|WN\.s\|\|/);
  assert.match(js, /\n  get:\(\)=>null, save:async\(\)=>\(\{ok:false,message:'This Mac’s settings could not be saved\.'\}\), setOwn:async\(\)=>\{\}, defaults:async\(\)=>null, apps:\(\)=>\[\]\};\n/);
  assert.match(js, /\n  Object\.assign\(WN,\{own:edgeLocal\(\),get:ds,/, 'the app gives it this Mac\'s');
  assert.match(fixtureJs, /\nObject\.assign\(WN,\{\n  get:\(\)=>WN\.s\|\|\(WN\.s=\{windowsEnabled:true,/);
});

test('a sample file is left out of the shipped build by its name, and a sample name left in stops the build', async () => {
  const { shippedWithoutSamples } = await import('../scripts/build-app-ui.mjs');
  const samples = { 'hide-sample.js': 'const HIDE_INVOICE={pages:[]};\nconst HIDE_SAMPLE={\n  review:async()=>({}),\n};\nHIDE.source=HIDE_SAMPLE;\n' };
  assert.equal(shippedWithoutSamples('const HIDE={source:null};', samples), 'const HIDE={source:null};');
  assert.throws(() => shippedWithoutSamples('const HIDE={source:null};\nHIDE.source=HIDE_SAMPLE;', samples), /the shipped bundle still names HIDE_SAMPLE from the sample file ui\/look\/hide-sample\.js/);
  // Every *-sample.js file of the new look is one the build knows to leave out.
  const { readdir } = await import('node:fs/promises');
  const named = (await readdir(path.join(root, 'ui/look'))).filter(f => /sample/i.test(f));
  assert.deepEqual(named, ['hide-sample.js', 'settings-sample.js']);
  for (const f of named) assert.ok(!js.includes((await readFile(path.join(root, 'ui/look', f), 'utf8')).slice(0, 60)), `${f} is not in the shipped bundle`);
});

test('the review harness is in neither the window markup nor the shipped bundle', () => {
  assert.doesNotMatch(body, /class="review"|id="notes"|Review shortcuts|review-stubs|class="cap"|\binert\b/);
  for (const id of ['count', 'lic', 'scenes', 'rvdemo', 'theme', 'caplbl', 'capdesc', 'menubar', 'deskhint', 'openapp', 'clock', 'mb-ok']) {
    assert.doesNotMatch(body, new RegExp(`id="${id}"`), `#${id} is review chrome`);
  }
  // The harness file, the demo-links switch, the review notes and the prototype's test hook.
  for (const bundle of [js]) {
    assert.doesNotMatch(bundle, /review harness, for the parity|rv-demo|renderNotes\(\)|window\.__ok\s*=|srcdoc|INTRO_HTML/);
  }
  assert.match(fixtureJs, /review harness, for the parity/, 'the fixture build puts the harness back');
  assert.match(fixtureJs, /id=\\"count\\"/);
  // With no caption on the page the button counter does nothing at all.
  assert.match(js, /function countButtons\(\)\{\n  if\(!\$\('#count'\)\) return;/);
});

test('the fixture switch is cut by name and a moved switch stops the build', async () => {
  const { shippedSourceSwitch } = await import('../scripts/build-app-ui.mjs');
  assert.match(shippedSourceSwitch("const fixture = a && b;\nx();"), /^const fixture = false;/);
  assert.throws(() => shippedSourceSwitch('const isFixture = true;'), /fixture switch could not be found in ui\/data\/source\.js/);
  assert.throws(() => shippedSourceSwitch('const fixture = 1;const fixture = 2;'), /fixture switch could not be found/);
});

test('every one of the 170 tool specs is in the bundle and names a catalogue tool', () => {
  const window = { location: { protocol: 'http:', hostname: '127.0.0.1', search: '' }, fetch: async () => ({}) };
  const sandbox = { window, document: { addEventListener() {} }, URL, URLSearchParams, Headers, Request };
  vm.runInNewContext(`${js}; this.SPECS = SPECS; this.TOOLS = TOOLS;`, sandbox);
  const ids = Object.keys(sandbox.SPECS);
  assert.equal(ids.length, 170);
  const tools = new Set(sandbox.TOOLS.map(t => t.id));
  for (const id of ids) assert.ok(tools.has(id), `spec ${id} is a catalogue tool`);
});

test('the app is set in the Mac\'s own type and loads no font files', () => {
  assert.match(css, /--font:-apple-system,BlinkMacSystemFont,system-ui,sans-serif/);
  assert.doesNotMatch(css, /@font-face/);
});

// The ⌘K quick answer evaluated `Function(expr)`; the app parses arithmetic itself.
test('quick-answer arithmetic: precedence, power, percent, brackets, junk rejected', () => {
  const sandbox = {};
  vm.runInNewContext(`${/\/\* calc:start \*\/([\s\S]*?)\/\* calc:end \*\//.exec(js)[1]}; this.calcExpr = calcExpr;`, sandbox);
  const { calcExpr } = sandbox;
  assert.equal(calcExpr('2+3*4'), 14);
  assert.equal(calcExpr('(2+3)*4'), 20);
  assert.equal(calcExpr('2^10'), 1024);
  assert.equal(calcExpr('2^3^2'), 512);
  assert.equal(calcExpr('10%3'), 1);
  assert.equal(calcExpr('-4+1'), -3);
  assert.equal(calcExpr('0.1+0.2'), 0.3);
  assert.equal(calcExpr('7/2'), 3.5);
  for (const bad of ['1/0', '2+', '(1', '1)', 'abc', '42', '', '1++', '2*()']) assert.equal(calcExpr(bad), null, bad);
});

test('the data layer loads before the prototype code that reads it', () => {
  const api = js.indexOf('window.OfficeKitApi = '), data = js.indexOf('window.OfficeKitData = '), app = js.indexOf("document.addEventListener('DOMContentLoaded'");
  assert.ok(api > 0 && data > api && app > data, `${api} < ${data} < ${app}`);
});
