import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

const html = readFileSync(new URL('../index.html', import.meta.url), 'utf8');

test('Extract PDF Pages starts with blank page ranges that fit any source length', () => {
  assert.match(html, /let pdfSplitGroups = \[\s*\{ id: 1, name: 'cover\.pdf', pageRanges: '' \},\s*\{ id: 2, name: 'appendix\.pdf', pageRanges: '' \}\s*\];/);
  assert.match(html, /rangeInput\.placeholder = 'For example: 1-3, 5'/);
  // Page-range mode still needs every group's ranges; odd/even mode (tools batch 1) needs none.
  assert.match(html, /const pdfSplitRangeMissing = activePdfTool === 'split' && pdfSplitParity\(\) === 'all' && pdfSplitGroups\.some\(group => !group\.pageRanges\.trim\(\)\)/);
  assert.match(html, /\|\| pdfSplitRangeMissing \|\|/);
});

test('Extract PDF Pages ends on the shared done card with Download ZIP', () => {
  assert.match(html, /case 'split': if \(pdfSplitParity\(\) !== 'all'\) return \{ \.\.\.spec, headline: [^\n]*downloadLabel: 'Download PDF'/);
  assert.match(html, /\n\s+return \{ \.\.\.spec, headline: `\$\{pdfSplitGroups\.length\} PDFs created`[^\n]*downloadLabel: 'Download ZIP'/);
});

test('Extract PDF Pages keeps its completed result within the three-button limit', () => {
  assert.match(html, /const add = document\.createElement\('button'\); add\.type = 'button'; add\.id = 'pdf-split-group-add';[^\n]*add\.hidden = Boolean\(pdfOutputBlob\)/);
  assert.match(html, /if \(activePdfTool === 'split'\) document\.getElementById\('pdf-split-group-add'\)\?\.setAttribute\('hidden', ''\)/);
  assert.match(html, /if \(activePdfTool === 'split'\) document\.getElementById\('pdf-split-group-add'\)\?\.removeAttribute\('hidden'\)/);
});
