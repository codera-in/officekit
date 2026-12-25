import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';
import { screenshotEditorSource, SCREENSHOT_MODULES } from '../scripts/build-app-ui.mjs';

// Phase H: the 1.0.190 Screenshot Editor runs whole; a change in its shape stops the build by name. Markup parity
// (every 1.0.190 id and data-attribute) is checked on the live page in ui-tests/screenshot-real.spec.mjs.
const read = p => fs.readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');
const html = read('legacy/index.html');
const workspace = read('assets/officekit-workspace.js');
const modules = Object.fromEntries(SCREENSHOT_MODULES.map(f => [f, read(`assets/${f}`)]));
const named = /build-app-ui: the 1\.0\.190 Screenshot Editor could not be used \(.+\)\. Update screenshotEditorSource/;

test('the 1.0.190 Screenshot Editor bundles whole and answers as it did', () => {
  const src = screenshotEditorSource(html, workspace, modules);
  assert.match(src, /^const OfficeKitScreenshotCode=\(shim\)=>/);
  assert.match(src, /bindScreenshotEditor\(\);/);
  assert.match(src, /async function officekitRenderScreenshotExact/);
});

test('a changed Screenshot Editor stops the build by name', () => {
  assert.throws(() => screenshotEditorSource(html.replace('/* SCREENSHOT EDITOR CLIENT START */', ''), workspace, modules), named);
  assert.throws(() => screenshotEditorSource(html.replace(/function bindScreenshotEditor/g, 'function bindEditor'), workspace, modules), named);
  assert.throws(() => screenshotEditorSource(html, workspace.replace('async function officekitRenderScreenshotExact', 'async function renderExact'), modules), named);
  assert.throws(() => screenshotEditorSource(html, workspace, { ...modules, 'officekit-screenshot-text.js': undefined }), named);
  assert.throws(() => screenshotEditorSource(html, workspace, { ...modules, 'officekit-screenshot-frame.js': 'function (' }), named);
  assert.throws(() => screenshotEditorSource(html, workspace,
    { ...modules, 'officekit-screenshot-autocrop.js': modules['officekit-screenshot-autocrop.js'].replace(/officekitScreenshotChoosePanel/g, 'choosePanel') }), named);
  assert.throws(() => screenshotEditorSource(html.replace("saveFormat: 'png'", "saveFormat: 'jpeg'"), workspace, modules), named);
});
