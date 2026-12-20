// Every PDF workbench task ends on the shared done card (approved result states, 2026-12-04). This replaces the
// per-tool "reveal the preview above the dock" checks: the card is what is revealed now, for every tool at once.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import vm from 'node:vm';

const sources = {
  source: readFileSync(new URL('../index.html', import.meta.url), 'utf8'),
  bundle: readFileSync(new URL('../dist-ui/index.html', import.meta.url), 'utf8'),
};
const sliceTools = readFileSync(new URL('../assets/officekit-slice-pdf-tools.js', import.meta.url), 'utf8');
const TOOLS = ['unlock', 'protect', 'compress', 'merge', 'split', 'images', 'delete-pages', 'reorder-pages', 'metadata', 'text', 'tables', 'images-to-pdf'];

for (const [name, html] of Object.entries(sources)) {
  test(`${name}: a finished PDF task shows the done card and reveals it, for every tool`, () => {
    const runTask = html.slice(html.indexOf('async function runPdfWorkbenchTask'), html.indexOf('function downloadPdfWorkbenchOutput'));
    assert.ok(runTask.length > 100, 'runPdfWorkbenchTask exists');
    assert.match(runTask, /setPdfWorkbenchWorking\(true, tool\);\s*setPdfWorkbenchStatus\(pdfWorkingLabel\(tool\)\);/);
    assert.match(runTask, /finally \{\s*setPdfWorkbenchWorking\(false, tool\);\s*renderPdfSelection\(\);\s*if \(doneContext && activePdfTool === tool\) \{\s*applyPdfDock\(\);\s*showPdfDone\(tool, doneContext\);\s*revealPdfWorkbenchResult\(document\.getElementById\('pdf-result'\), 'start', true\);/);
    // The old scroll-the-preview-above-the-dock path and its observer are gone.
    assert.doesNotMatch(runTask, /scroll-margin-bottom|ResizeObserver/);
    const spec = html.slice(html.indexOf('function pdfDoneSpec'), html.indexOf('function showPdfDone'));
    for (const tool of TOOLS) assert.match(spec, new RegExp(`case '${tool}':`), `${tool} has a done card`);
    // Binary results publish Download only (no Copy summary) with the done card's label, and offer Show in Finder.
    assert.match(runTask, /officekitPublishBinaryResult\([^;]*\{noCopy:true,downloadLabel:pdfDoneSpec\(tool,doneContext\)\?\.downloadLabel,reveal:true\}\)/);
  });

  test(`${name}: a rejected unlock password is inline, saves nothing and files no bug report`, () => {
    const wrong = html.slice(html.indexOf('function showPdfUnlockWrongPassword'), html.indexOf('function clearPdfUnlockError'));
    assert.match(wrong, /That password didn’t open this PDF\. Check caps lock and try again\./);
    assert.match(wrong, /Nothing was saved/);
    assert.match(html, /id = 'pdf-unlock-error'[^\n]*setAttribute\('role', 'alert'\)[^\n]*data-officekit-no-bug-report/);
    assert.match(html, /The password you use to open it\. OfficeKit never guesses passwords\./);
  });
}

test('slice tools hand their result to the same done card', () => {
  assert.match(sliceTools, /shell\.done\(tool, done\)/);
  assert.match(sliceTools, /shell\.workingLabel\(tool\)/);
});

test('the result reveal scrolls immediately and respects reduced motion', () => {
  const source = sources.source.match(/function revealPdfWorkbenchResult\(target, alignment = 'start', immediate = false\) \{[\s\S]*?\n        \}/)?.[0];
  assert.ok(source, 'the shared PDF result reveal helper exists');
  const context = { window: { matchMedia: () => ({ matches: true }) } };
  vm.runInNewContext(`${source}\nglobalThis.reveal = revealPdfWorkbenchResult;`, context);
  const calls = [];
  context.reveal({ scrollIntoView: options => calls.push([options.block, options.behavior]) });
  context.window.matchMedia = () => ({ matches: false });
  context.reveal({ scrollIntoView: options => calls.push([options.block, options.behavior]) }, 'start', true);
  assert.deepEqual(calls, [['start', 'auto'], ['start', 'auto']]);
});
