import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';
import { pdfEditorHelpersSource } from '../scripts/build-app-ui.mjs';

// PDF editor (plan 2026-12-20-redesign-phase-d3b-editor-statements): the page-geometry and edit helpers come from
// 1.0.190's assets/officekit-pdf-editor.js unchanged, and the build stops by name when they move or answer differently.
const source = fs.readFileSync(new URL('../assets/officekit-pdf-editor.js', import.meta.url), 'utf8');
const named = /build-app-ui: the PDF editor helpers could not be taken from assets\/officekit-pdf-editor\.js/;

test('the 1.0.190 editor helpers are taken whole', () => {
  assert.equal(pdfEditorHelpersSource(source), source);
});

test('the build stops by name when the helpers move, break or answer differently', () => {
  assert.throws(() => pdfEditorHelpersSource(source.replace(/REPLACEMENT_FONTS/g, 'FONTS')), named);
  assert.throws(() => pdfEditorHelpersSource('window.OfficeKitPdfEditor = ;'), named);
  assert.throws(() => pdfEditorHelpersSource(`${source}\nwindow.OfficeKitPdfEditor.displayPoint = (x, y) => ({ x, y });`), named);
});
