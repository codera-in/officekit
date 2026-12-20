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
const body = await readFile(path.join(out, 'officekit-app.body.html'), 'utf8');
test.after(() => rm(out, { recursive: true, force: true }));

test('the bundle runs under the app CSP: no eval, no inline handlers, no remote fonts', () => {
  assert.doesNotMatch(js, /\bFunction\(|\beval\(/);
  assert.doesNotMatch(js + body, /\son[a-z]+="/);
  assert.doesNotMatch(js + css + body, /fonts\.googleapis|fonts\.gstatic/);
});

// Code that Phase J removes still reads the review controls, so they stay as empty stand-ins: hidden and inert.
test('the review-only parts of the prototype are gone or inert', () => {
  assert.doesNotMatch(body, /class="review"|id="notes"|Review shortcuts/);
  const stubs = /<div id="review-stubs" hidden inert>(.*?)<\/div>\n/.exec(body);
  assert.ok(stubs, 'one inert stand-in block');
  for (const id of ['lic', 'scenes', 'rvdemo']) assert.equal(body.split(`id="${id}"`).length - 1, 1, id), assert.ok(stubs[1].includes(`id="${id}"`), `${id} only as a stand-in`);
  assert.match(body, /<div class="cap" hidden>[^\n]*id="count"/, 'the review caption and its button count are hidden');
  assert.doesNotMatch(js, /window\.__ok\s*=|renderNotes\(\)/);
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

test('the bundled fonts are the redesign three, loaded from the app', () => {
  for (const name of ['Instrument Sans', 'Bricolage Grotesque', 'Spline Sans Mono']) {
    assert.match(css, new RegExp(`@font-face\\s*\\{[^}]*font-family:\\s*'${name}'[^}]*url\\(\\./fonts/`), name);
  }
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
