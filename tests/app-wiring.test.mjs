import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import vm from 'node:vm';
import { wireSteps, writeAppBundle } from '../scripts/build-app-ui.mjs';
import { startAppPage } from './helpers/app-page.mjs';
import { FakeDocument } from './helpers/fake-dom.mjs';

// The shipped app never falls back to the prototype it is built on. The window is the approved prototype with the real
// app wired over it (ui/wire) in one start-up function. These tests hold three things: a wiring step that throws does
// not skip the steps after it, a failed or unfinished start closes the window instead of leaving the prototype's sample
// data and made-up runs standing, and every tool the app can open has a wire owner.
const root = new URL('..', import.meta.url).pathname;
const out = await mkdtemp(path.join(os.tmpdir(), 'officekit-app-wiring-'));
await writeAppBundle({ root, outDir: out });
const js = await readFile(path.join(out, 'officekit-app.js'), 'utf8');
test.after(() => rm(out, { recursive: true, force: true }));
const wiringCode = fs.readFileSync(path.join(root, 'ui/data/wiring.js'), 'utf8');

// ui/data/wiring.js on its own, on a small page: #mac holds the window and its popups, as index.html has them.
function wiringOn() {
  const document = new FakeDocument(), mac = document.createElement('div'), win = document.createElement('div'), sheet = document.createElement('div');
  mac.id = 'mac'; win.id = 'win'; sheet.id = 'sheet';
  mac.append(win, sheet); document.body.append(mac);
  const later = [], held = {};
  const window = { setTimeout: fn => later.push(fn), addEventListener: (type, fn, capture) => { assert.equal(capture, true, 'ahead of the app\'s own listeners'); held[type] = fn; } };
  vm.runInNewContext(wiringCode, { window });
  return { W: window.OfficeKitWiring, document, mac, win, sheet, later, held };
}

// Tool ids the API can list: the registry the catalogue serves (officekit/engines/engine_comms.py TOOL_REGISTRY plus
// the officekit/tool_catalog slices), read the way tests/app-parity-inventory.test.mjs reads it.
function registryToolIds() {
  const files = ['officekit/engines/engine_comms.py', ...fs.readdirSync(path.join(root, 'officekit/tool_catalog'))
    .filter(f => f.endsWith('.py') && !f.startsWith('__')).map(f => `officekit/tool_catalog/${f}`)];
  const ids = new Set();
  for (const file of files) {
    let src = fs.readFileSync(path.join(root, file), 'utf8');
    if (file.endsWith('engine_comms.py')) src = src.slice(src.indexOf('TOOL_REGISTRY = ['), src.indexOf('\n]\n', src.indexOf('TOOL_REGISTRY = [')));
    for (const m of src.matchAll(/\{\s*"id":\s*"([a-z0-9_]+)"/g)) ids.add(m[1]);
  }
  return [...ids];
}
// The failed steps, as plain values (the page is another realm).
const failures = W => JSON.parse(JSON.stringify(W.failed()));
// The tools of a started bundle that the prototype would answer on its own, by name.
const unwired = (page, ids) => ids.filter(id => !page.OfficeKitWiring.tool(id));
// The first step of one wire file, made to throw (a wire file starts with its own comment, then its step).
function throwingStep(bundle, file) {
  const at = bundle.indexOf(fs.readFileSync(path.join(root, 'ui/wire', file), 'utf8').slice(0, 80)), open = 'try{\nif(OfficeKitData.source===\'real\'';
  const step = bundle.indexOf(open, at);
  assert.ok(at > 0 && step > at, `${file} has a guarded step in the bundle`);
  return `${bundle.slice(0, step)}try{\nthrow new Error('this step throws');\n${bundle.slice(step + 'try{\n'.length)}`;
}

test('a step that throws is recorded by file, and the error still reaches the page', () => {
  const { W, later } = wiringOn();
  const boom = new Error('x is not a function');
  W.fail('ui/wire/pdf.js', boom);
  assert.deepEqual(failures(W), [{ step: 'ui/wire/pdf.js', message: 'x is not a function' }]);
  assert.equal(later.length, 1);
  assert.throws(() => later[0](), e => e === boom, 'thrown again on a timer, for the console and window.onerror');
  W.fail('ui/wire/pdf.js', new Error('y'.repeat(500)));
  assert.equal(W.failed()[1].message.length, 200, 'a long message is cut');
});

test('a start that finished with every step done leaves the window alone', () => {
  const { W, document, mac, win } = wiringOn();
  assert.equal(W.ok(), false, 'not ok before the start-up says it finished');
  W.finished();
  assert.equal(W.check(document), true);
  assert.equal(W.closed(), false);
  assert.equal(mac.children.length, 2);
  assert.notEqual(win.inert, true);
});

test('a start that never finished closes the window: a plain popup, no button, nothing behind it usable', () => {
  const { W, document, mac, win, sheet } = wiringOn();
  assert.equal(W.check(document), false);
  assert.equal(W.closed(), true);
  assert.equal(win.inert, true);
  assert.equal(sheet.inert, true);
  const box = document.getElementById('ok-closed');
  assert.equal(box.className, 'sheet on', 'the app\'s own popup');
  assert.equal(box.getAttribute('role'), 'alertdialog');
  assert.equal(box.querySelector('h2').textContent, 'OfficeKit could not start properly.');
  assert.match(box.querySelector('p').textContent, /^Part of the app did not load, so it is closed rather than show you something that is not real\. Nothing on this Mac was changed\. Quit OfficeKit and open it again\./);
  assert.equal(box.querySelectorAll('button').length, 0, 'there is nothing to press: the popup stays');
  assert.equal(box.querySelectorAll('p').length, 1, 'no step failed, so none is named');
  assert.notEqual(box.inert, true);
  assert.equal(mac.children.at(-2).className, 'scrim on');
  W.check(document);
  assert.equal(mac.children.length, 4, 'closed once');
});

test('a start that finished with a failed step closes the window and names the step', () => {
  const { W, document } = wiringOn();
  W.fail('ui/wire/privacy.js', new Error('boom')); W.fail('ui/wire/privacy.js', new Error('again')); W.fail('ui/wire/pdf.js', new Error('boom'));
  W.finished();
  assert.equal(W.check(document), false);
  assert.equal(document.getElementById('ok-closed').querySelectorAll('p')[1].textContent, 'Did not load: ui/wire/privacy.js, ui/wire/pdf.js');
});

test('a closed window answers no key, click, typing or dropped file', () => {
  const { W, document, held } = wiringOn();
  const event = () => ({ stopped: 0, prevented: 0, stopImmediatePropagation() { this.stopped++; }, preventDefault() { this.prevented++; } });
  for (const type of ['keydown', 'click', 'pointerdown', 'input', 'change', 'paste', 'dragover', 'drop']) assert.equal(typeof held[type], 'function', type);
  const before = event(); held.keydown(before); held.drop(before);
  assert.deepEqual([before.stopped, before.prevented], [0, 0], 'an open window is left alone');
  W.check(document);
  const key = event(), drop = event();
  held.keydown(key); held.drop(drop);
  assert.deepEqual([key.stopped, key.prevented], [1, 0], 'the key reaches no listener of the app; ⌘Q stays the Mac\'s');
  assert.deepEqual([drop.stopped, drop.prevented], [1, 1], 'a dropped file is not opened by the window');
});

test('the build puts each wire step in a try of its own and leaves shared declarations where they were', () => {
  const src = "/* a file */\nconst SHARED={n:0};\nfunction shared(){ return 1; }\nif(OfficeKitData.source==='real'){\n  const own=`\n}\n`;\n  SHARED.n++;\n}\nlet later=2;\nif(OfficeKitData.source==='real'&&SPECS.x){\n  later++;\n}\n";
  const got = wireSteps('demo.js', src);
  assert.equal(got.steps, 2);
  assert.equal(got.source, "/* a file */\nconst SHARED={n:0};\nfunction shared(){ return 1; }\ntry{\nif(OfficeKitData.source==='real'){\n  const own=`\n}\n`;\n  SHARED.n++;\n}\n}catch(e){ OfficeKitWiring.fail(\"ui/wire/demo.js\",e); }\nlet later=2;\ntry{\nif(OfficeKitData.source==='real'&&SPECS.x){\n  later++;\n}\n}catch(e){ OfficeKitWiring.fail(\"ui/wire/demo.js\",e); }\n");
  assert.deepEqual(wireSteps('plain.js', 'const A=1;\n'), { source: 'const A=1;\n', steps: 0 });
  // A step whose end cannot be found stops the build by name, rather than ship it unguarded.
  assert.throws(() => wireSteps('odd.js', "if(OfficeKitData.source==='real'){\n  go();\n  }\n"), /build-app-ui: a wiring step in ui\/wire\/odd\.js \(line 1\) has no end/);
  // Any other top-level statement that only runs in the real app must be a step too.
  assert.throws(() => wireSteps('loose.js', "if (OfficeKitData.source === 'real') {\n  go();\n}\n"), /build-app-ui: ui\/wire\/loose\.js \(line 1\) has a top-level "if" that is not a wiring step/);
});

test('with a step that throws, the steps after it still run and the window is closed', () => {
  const ran = [];
  const files = { 'one.js': "const ONE=1;\nif(OfficeKitData.source==='real'){\n  ran.push('one');\n}\n", 'two.js': "function two(){ return ONE+1; }\nif(OfficeKitData.source==='real'){\n  ran.push('two starts');\n  missing();\n  ran.push('two ends');\n}\n",
    'three.js': "if(OfficeKitData.source==='real'){\n  ran.push('three sees '+two());\n}\n" };
  const { W, document, later } = wiringOn();
  const steps = Object.entries(files).map(([f, s]) => wireSteps(f, s).source).join('\n');
  vm.runInNewContext(`'use strict';\n(()=>{\n${steps}\nOfficeKitWiring.finished();\n})();`, { OfficeKitWiring: W, OfficeKitData: { source: 'real' }, ran });
  assert.deepEqual(ran, ['one', 'two starts', 'three sees 2']);
  assert.deepEqual(failures(W), [{ step: 'ui/wire/two.js', message: 'missing is not defined' }]);
  assert.equal(later.length, 1);
  assert.equal(W.check(document), false);
  assert.equal(W.closed(), true);
});

test('every top-level real-app statement of every wire file is a guarded step in the bundle', () => {
  const dir = path.join(root, 'ui/wire');
  let steps = 0;
  for (const file of fs.readdirSync(dir).filter(f => f.endsWith('.js'))) {
    const src = fs.readFileSync(path.join(dir, file), 'utf8'), n = src.split('\n').filter(line => /^if\b/.test(line)).length;
    assert.ok(js.includes(src.slice(0, 80)), `ui/wire/${file} is in the bundle`);
    assert.equal(wireSteps(file, src).steps, n, `ui/wire/${file}`);
    assert.equal(js.split(`}catch(e){ OfficeKitWiring.fail("ui/wire/${file}",e); }`).length - 1, n, `ui/wire/${file} in the bundle`);
    steps += n;
  }
  assert.ok(steps >= 30, `${steps} steps`);
  // The start-up says it finished as its last statement, and the check is a listener of its own after it.
  assert.match(js, /\nOfficeKitWiring\.finished\(\);\n\}\);\ndocument\.addEventListener\('DOMContentLoaded',\(\)=>\{ OfficeKitWiring\.check\(document\); \}\);\n$/);
});

test('the shipped bundle starts with every step done and the window open', () => {
  const { page, thrown } = startAppPage(js);
  assert.deepEqual(thrown, []);
  assert.deepEqual(failures(page.OfficeKitWiring), []);
  assert.equal(page.OfficeKitWiring.ok(), true);
  assert.equal(page.OfficeKitWiring.closed(), false);
});

test('one wire file that throws in the shipped bundle: the rest is still wired, and the window is closed', () => {
  const { page, thrown } = startAppPage(throwingStep(js, 'privacy.js'));
  assert.deepEqual(thrown, [], 'the start-up itself went on');
  assert.deepEqual(failures(page.OfficeKitWiring), [{ step: 'ui/wire/privacy.js', message: 'this step throws' }]);
  // Steps before it and after it ran: their tools are wired. Its own tools are not, and nothing stands in for them.
  assert.equal(page.OfficeKitWiring.tool('pdf_merge'), 'run');
  assert.equal(page.OfficeKitWiring.tool('storage_analyzer'), 'page');
  assert.deepEqual(unwired(page, registryToolIds()).sort(), ['password_generator', 'pii_redaction']);
  assert.equal(page.OfficeKitWiring.ok(), false);
  assert.equal(page.OfficeKitWiring.closed(), true);
});

test('a start-up that throws outside every step never finishes, and the window is closed', () => {
  const broken = js.replace('\nOfficeKitWiring.finished();\n', '\nnull.prototypeStillStanding;\nOfficeKitWiring.finished();\n');
  assert.notEqual(broken, js);
  const { page, thrown } = startAppPage(broken);
  assert.equal(thrown.length, 1);
  assert.deepEqual(failures(page.OfficeKitWiring), []);
  assert.equal(page.OfficeKitWiring.ok(), false);
  assert.equal(page.OfficeKitWiring.closed(), true);
});

test('every tool the app can open is wired: none falls through to the prototype\'s made-up run', () => {
  const { page } = startAppPage(js);
  const ids = registryToolIds(), W = page.OfficeKitWiring;
  assert.ok(ids.length >= 150, `registry parse found only ${ids.length} tools`);
  assert.deepEqual(unwired(page, ids), [], 'these tools have no wire owner: their page and run would be the prototype\'s. Wire them (ui/wire) or take them out of the catalogue');
  // How each is wired is said outright, never allowed in bulk. 'run': the prototype's form, run by a wire file that
  // claimed it (FENCE.runs): the calculators, which the API answers, and the PDF tools.
  const how = kind => ids.filter(id => W.tool(id) === kind);
  for (const id of how('run')) assert.ok(page.OfficeKitCalculators.has(id) || /^pdf_/.test(id), `${id} runs on the prototype's form: only a calculator or a PDF tool may`);
  assert.deepEqual(how('run').filter(id => page.OfficeKitCalculators.has(id)).sort(), [...page.OfficeKitCalculators.ids].sort(), 'every calculator is answered by the API');
  // 'source': the new look's own page on a source a wire file sets (Hide personal details ← ui/wire/privacy.js).
  assert.deepEqual(how('source'), ['pii_redaction']);
  // 'page': a wire file's own page in the prototype's place. Nothing else.
  assert.equal(how('page').length + how('run').length + how('source').length, ids.length);
  // The prototype's two tools the app does not have stay closed even if a catalogue were to list them.
  const extra = Object.keys(page.SPECS).filter(id => !ids.includes(id));
  assert.deepEqual(extra.sort(), ['color_reader', 'window_layouts']);
  assert.deepEqual(unwired(page, extra).sort(), ['color_reader', 'window_layouts']);
  assert.equal(W.tool('no_such_tool'), null, 'a tool with no page of its own is not wired');
});

test('the guard names a tool whose wire page goes missing, and one whose run is no longer claimed', () => {
  const noPage = js.replace('  BESPOKE.password=(spec,v,t)=>{', '  const passwordPage=(spec,v,t)=>{');
  assert.notEqual(noPage, js);
  assert.deepEqual(unwired(startAppPage(noPage).page, registryToolIds()), ['password_generator']);
  const noRun = js.replace('FENCE.runs.push(spec=>OfficeKitCalculators.has(spec.id));', '');
  assert.notEqual(noRun, js);
  assert.deepEqual(unwired(startAppPage(noRun).page, registryToolIds()).sort(), [...startAppPage(js).page.OfficeKitCalculators.ids].sort());
});

test('in the real app the prototype\'s own run, Copy and Download are refused, and an unwired tool does not open', () => {
  const fence = fs.readFileSync(path.join(root, 'ui/wire/fence.js'), 'utf8'), owned = fs.readFileSync(path.join(root, 'ui/wire/owned.js'), 'utf8');
  // First and last of the wiring, so every wire file wraps the fence and none can open a tool past the last check.
  const first = js.indexOf(fence.slice(0, 80)), last = js.indexOf(owned.slice(0, 80));
  assert.ok(first > 0 && last > first);
  for (const file of fs.readdirSync(path.join(root, 'ui/wire')).filter(f => !['fence.js', 'owned.js'].includes(f))) {
    const at = js.indexOf(fs.readFileSync(path.join(root, 'ui/wire', file), 'utf8').slice(0, 80));
    assert.ok(at > first && at < last, `ui/wire/${file} is between the fence and the last check`);
  }
  assert.match(fence, /if\(\$\('#b-act'\)\.disabled\|\|tstate\(spec\)\.busy\) return;\n    notWired\(st\.tool\);/);
  assert.match(fence, /\(id==='b-copy'\|\|id==='b-dl'\)/);
  assert.match(fence, /cannot run in this version of OfficeKit\.<\/h2><p class="sub">Nothing was made and nothing on this Mac was changed\./);
  assert.equal((fence.match(/<button/g) || []).length, 1, 'the popup has one button: Close');
  // A page nobody wired is taken out of the prototype's table, and the prototype's form is drawn only for a claimed run
  // or by a wire page that asks for it.
  assert.match(owned, /for\(const k of CLOSED\) BESPOKE\[k\]=closedPage;/);
  assert.match(owned, /drawTool=function\(spec,v,t\)\{ if\(!claimed\(spec\)&&!tstate\(spec\)\.generic\) return closedPage\(spec,v,t\);/);
  // Hashes is a name for a view of the developer page: the prototype's own redirect, which the last step names.
  assert.match(owned, /const OPENS=\{crypto_hashes:'developer_utilities'\};/);
  assert.match(fs.readFileSync(path.join(root, 'ui/proto/parity-fix-dev.js'), 'utf8'), /openTool=function\(id,rerender\)\{ return id==='crypto_hashes'\?dvGo\('Hash'\):openTool_hash\.apply\(this,arguments\); \};/);
});
