// Bundles the approved prototype (ui/) into the app's front end, officekit-app.js and officekit-app.css, in the
// prototype's own build order (its build.py), as external files the CSP's 'self' allows. The window markup is index.html.
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { mkdir, readFile, readdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import vm from 'node:vm';

const APP_ORDER_HEAD = ['core.js', 'render.js', 'bespoke.js', 'extras.js', 'newtools.js', 'colorreader.js'];
const APP_ORDER_TAIL = ['look.js', 'charts.js', 'ease.js', 'settings.js', 'settings-sample.js', 'zones.js', 'choose.js', 'suggest.js', 'hide.js', 'hide-sample.js', 'plain.js', 'polish.js', 'work.js', 'board.js', 'desk.js', 'main.js'];

// JSON that is safe inside a script and has no raw "<".
const jsJson = value => JSON.stringify(value).replace(/</g, '\\u003c').replace(/>/g, '\\u003e').replace(/\u2028/g, '\\u2028');
// How many tools Home and the intro say OfficeKit has: the catalogue's count (ui/tools.json, the same list the
// website counts) rounded down to ten, so the headline never says more than there is and never goes stale.
export const toolsSaid = count => `${Math.floor(count / 10) * 10}+ tools.`;

// The data workbench's CSV/TSV formula guard is cut out of assets/officekit-results.js (the rest of that file binds to
// the old page). If the function moves or changes shape, stop the build by name rather than bundle a guard that is
// missing, truncated or no longer guards.
export function csvFormulaGuardSource(results) {
  const fail = why => { throw new Error(`build-app-ui: csvFormulaGuard could not be cut out of assets/officekit-results.js (${why}). Update csvFormulaGuardSource in scripts/build-app-ui.mjs to the function's new shape.`); };
  const found = /function csvFormulaGuard\(value\) \{[\s\S]*?\n  \}/.exec(results);
  if (!found) fail('no "function csvFormulaGuard(value) {" ending in a two-space "}"');
  let guard;
  try { guard = vm.runInNewContext(`${found[0]};csvFormulaGuard`); } catch (error) { fail(`the cut does not run: ${error.message}`); }
  const cases = [['=1+1', "'=1+1"], ['@x', "'@x"], ['\u0007a', "'\u0007a"], ['-', '-'], ['plain', 'plain']];
  if (typeof guard !== 'function' || cases.some(([input, output]) => guard(input) !== output)) fail('the cut no longer guards formulas');
  return found[0];
}

// Copy table turns the exported CSV into tab-separated text with 1.0.190's csvToTsv (assets/officekit-results.js), cut
// out like csvFormulaGuard; a changed shape stops the build by name.
export function csvToTsvSource(results) {
  const fail = why => { throw new Error(`build-app-ui: csvToTsv could not be cut out of assets/officekit-results.js (${why}). Update csvToTsvSource in scripts/build-app-ui.mjs to the function's new shape.`); };
  const found = /function csvToTsv\(csv\) \{[\s\S]*?\n  \}/.exec(results);
  if (!found) fail('no "function csvToTsv(csv) {" ending in a two-space "}"');
  let convert;
  try { convert = vm.runInNewContext(`${found[0]};csvToTsv`); } catch (error) { fail(`the cut does not run: ${error.message}`); }
  let out = '';
  try { out = convert('a,"b,c"\n=1,2\n'); } catch (error) { fail(`the cut no longer converts: ${error.message}`); }
  if (out !== "a\tb,c\n'=1\t2") fail('the cut no longer converts CSV to guarded TSV');
  return found[0];
}

// The 1.0.190 PDF API client (merge, split, compress, images, metadata, unlock, protect, delete/reorder pages, text,
// tables, page thumbnails and the password bound) is cut out of legacy/index.html between its START/END markers, with
// officekitReadApiResponse, the error reader it calls. If either moves or stops running, the build stops by name.
const PDF_CLIENT = ['officekitRunPdfTask', 'officekitExtractPdfText', 'officekitGetPdfTablePreview', 'officekitExportPdfTable',
  'officekitGetPdfPageThumbnails', 'officekitPdfPasswordValidationMessage', 'parsePdfPageSelection', 'compactPdfPageNumbers'];
export function pdfClientSource(html) {
  const fail = why => { throw new Error(`build-app-ui: the PDF API client could not be cut out of legacy/index.html (${why}). Update pdfClientSource in scripts/build-app-ui.mjs to its new shape.`); };
  const start = html.indexOf('/* PDF API CLIENT START */'), end = html.indexOf('/* PDF API CLIENT END */');
  if (start < 0 || end < start) fail('no "/* PDF API CLIENT START */ … /* PDF API CLIENT END */" block');
  const reader = /async function officekitReadApiResponse\(response\) \{[\s\S]*?\n {8}\}/.exec(html);
  if (!reader) fail('no "async function officekitReadApiResponse(response) {" ending in an eight-space "}"');
  const source = `${reader[0]}\n${html.slice(start, end)}`;
  let api;
  try { api = vm.runInNewContext(`${source};({${PDF_CLIENT.join(',')}})`, { TextEncoder, Error, Array, Number, Set, Object, BigInt, String }); }
  catch (error) { fail(`the cut does not run: ${error.message}`); }
  if (PDF_CLIENT.some(name => typeof api[name] !== 'function')) fail(`the cut no longer defines ${PDF_CLIENT.filter(name => typeof api[name] !== 'function').join(', ')}`);
  if (api.compactPdfPageNumbers([1, 2, 3, 5]) !== '1-3,5' || !api.officekitPdfPasswordValidationMessage('x'.repeat(128)) || api.officekitPdfPasswordValidationMessage('ok') !== '') {
    fail('the cut no longer checks page lists and password bounds');
  }
  return source;
}

// The 1.0.190 Bank Statement Extractor client (form data, column mapping JSON and the corrected-rows CSV) is cut out of
// legacy/index.html between its START/END markers, with its input-error copy and the mapping check it ran after a
// re-read. If any part moves or stops checking, the build stops by name.
const STATEMENT_CLIENT = ['officekitStatementFormData', 'officekitStatementMappingJson', 'officekitBuildStatementCorrectionCsv',
  'officekitStatementInputErrorMessage', 'officekitStatementMappingMatchesResponse'];
export function statementClientSource(html) {
  const fail = why => { throw new Error(`build-app-ui: the statement client could not be cut out of legacy/index.html (${why}). Update statementClientSource in scripts/build-app-ui.mjs to its new shape.`); };
  const start = html.indexOf('/* STATEMENT LOCALE CLIENT START */'), end = html.indexOf('/* STATEMENT LOCALE CLIENT END */');
  if (start < 0 || end < start) fail('no "/* STATEMENT LOCALE CLIENT START */ … /* STATEMENT LOCALE CLIENT END */" block');
  const inputError = /function officekitStatementInputErrorMessage\(status, detail, fileName\) \{[\s\S]*?\n {8}\}/.exec(html);
  if (!inputError) fail('no "function officekitStatementInputErrorMessage(status, detail, fileName) {" ending in an eight-space "}"');
  const matches = /function officekitStatementMappingMatchesResponse\(data, mapping\) \{[\s\S]*?\n {8}\}/.exec(html);
  if (!matches) fail('no "function officekitStatementMappingMatchesResponse(data, mapping) {" ending in an eight-space "}"');
  const source = `${html.slice(start, end)}\n${inputError[0]}\n${matches[0]}`;
  let api;
  try { api = vm.runInNewContext(`${source};({${STATEMENT_CLIENT.join(',')}})`, { TextEncoder, Error, Array, Number, Set, Map, Object, String, JSON, Symbol }); }
  catch (error) { fail(`the cut does not run: ${error.message}`); }
  if (STATEMENT_CLIENT.some(name => typeof api[name] !== 'function')) fail(`the cut no longer defines ${STATEMENT_CLIENT.filter(name => typeof api[name] !== 'function').join(', ')}`);
  const throws = fn => { try { fn(); return false; } catch { return true; } };
  const mapping = { date: 0, desc: 1, debit: 2, credit: 3, amount: null, balance: 4 };
  if (api.officekitStatementMappingJson(mapping) !== JSON.stringify(mapping) || !throws(() => api.officekitStatementMappingJson({ ...mapping, amount: 2 }))
    || !throws(() => api.officekitStatementFormData(null, 'xx', 'auto', class {}))
    || api.officekitStatementInputErrorMessage(413, '', 'a.pdf') !== 'a.pdf is larger than OfficeKit’s 64 MiB limit. Choose a smaller file.'
    || !throws(() => api.officekitBuildStatementCorrectionCsv({ raw_rows: [['x']], column_mapping: {}, excluded_rows: [] }, [{ date: '1', description: 'x', debit: '1', credit: '2', balance: '', sourceRowIndex: null }], new Set()))) {
    fail('the cut no longer checks the statement form, mapping and corrections');
  }
  return source;
}

// The 1.0.190 PDF editor's pure helpers (page geometry, annotation moves, drag previews, text-edit defaults and the
// replacement fonts) come from assets/officekit-pdf-editor.js, run whole in a private scope (its mount() is never
// called). If the file stops exporting them or they stop answering as 1.0.190 did, the build stops by name.
const PDF_EDITOR_HELPERS = ['pointInPage', 'displayPoint', 'annotationChange', 'previewDescriptor', 'textEditDefaults', 'REPLACEMENT_FONTS'];
export function pdfEditorHelpersSource(source) {
  const fail = why => { throw new Error(`build-app-ui: the PDF editor helpers could not be taken from assets/officekit-pdf-editor.js (${why}). Update pdfEditorHelpersSource in scripts/build-app-ui.mjs to its new shape.`); };
  let api;
  try { const window = {}; vm.runInNewContext(source, { window }); api = window.OfficeKitPdfEditor; } catch (error) { fail(`the file does not run: ${error.message}`); }
  if (!api || PDF_EDITOR_HELPERS.some(name => !api[name])) fail(`it no longer exports ${PDF_EDITOR_HELPERS.filter(name => !api || !api[name]).join(', ')}`);
  const g = { width: 400, height: 600, rotation: 0, crop_box: [0, 0, 400, 600] };
  const p = api.displayPoint(10, 20, g), q = api.pointInPage(50, 150, { left: 0, top: 0, width: 400, height: 600 }, g);
  const moved = api.annotationChange({ id: 'a', page: 1, x: 0, y: 0, width: 10, height: 10, points: [[0, 0]] }, [1, 0, 11, 10]);
  if (p.x !== 10 || p.y !== 580 || q.x !== 50 || q.y !== 450 || moved.points[0][0] !== 1 || api.textEditDefaults({}).font !== 'Helvetica' || api.REPLACEMENT_FONTS.length !== 12) {
    fail('the helpers no longer answer as 1.0.190 did');
  }
  return source;
}

// The 1.0.190 image code (Phase D4) runs whole in a private scope: Resize, convert & compress (presets, entry steps,
// preset matching, the estimate line), the Image tools slice (form builders, bounds, response checks, error copy), the
// one /api/image-texts client and the QR code's payload and styling. Each file is run here and asked a few questions
// 1.0.190 answered; if it no longer exports them or answers differently, the build stops by name.
const IMAGE_FILES = {
  'officekit-image-batch.js': {
    load: source => { const window = {}; vm.runInNewContext(source, { window }); return window.officekitImageBatch; },
    ok: b => Object.keys(b.PRESETS).join() === 'email,web,instagram,print' && Object.keys(b.ENTRY_STEPS).length === 9 && b.STEP_ORDER.length === 9
      && b.presetFor(JSON.parse(JSON.stringify(b.PRESETS.web.steps))) === 'web' && b.presetFor([]) === 'mine'
      && b.estimateText(86e6, 7.4e6) === '86.0 MB → about 7.4 MB' && !b.addableSteps([{ type: 'resize' }]).includes('resize'),
  },
  'officekit-slice-image.js': {
    load: source => { const window = { OfficeKitExtensions: { register() {} }, addEventListener() {} }; vm.runInNewContext(source, { window, FormData, Blob, atob, URL }); return window.OfficeKitImageTools; },
    ok: t => t.collageCanvas({ columns: 3, cell_width: 1200, cell_height: 800, gap: 20, padding: 40, background: '#ffffff', format: 'png' }, 4).width === 3720
      && t.errorMessageFromResponse(413, '') === 'The image is too large for this tool.' && t.validateDataUriText('').reason === 'Paste a data URI that starts with data:image/.'
      && t.LIMITS.collageFiles === 50 && t.LIMITS.contactSheetFiles === 200 && (() => { try { t.buildIconPackForm(new Blob(), {}, 'pad'); return false; } catch (e) { return e.message === 'Choose at least one platform.'; } })(),
  },
  'officekit-image-text.js': {
    load: source => { const root = {}; vm.runInNewContext(source, root); return root.officekitImageText; },
    ok: x => x.summary({ lines: [{}, {}], language: 'en' }) === '2 lines · English' && x.UNAVAILABLE === "Text reading isn't available on this Mac."
      && x.validResult({ text: 'a', lines: [{ text: 'a', x: 0, y: 0, width: 1, height: 1 }], width: 1, height: 1, engine: 'vision', language: null })
      && !x.validResult({ text: 'a', lines: [], width: 1, height: 1, engine: 'cloud', language: null }),
  },
  'officekit-qr.js': {
    load: source => { const window = { document: {} }; vm.runInNewContext(source, { window }); return window.OfficeKitQr; },
    ok: q => q.payload('wifi', { ssid: 'Home;1', password: 'p' }, 'WPA') === 'WIFI:T:WPA;S:Home\\;1;P:p;;' && q.payload('link', { url: ' ' }) === ''
      && q.sizePx('large') === 1024 && q.errorCorrection(true) === 'H' && q.colourHex('navy') === '#1e3a8a',
  },
};
export function imageCodeSource(file, source) {
  const fail = why => { throw new Error(`build-app-ui: the 1.0.190 image code in assets/${file} could not be used (${why}). Update imageCodeSource in scripts/build-app-ui.mjs to its new shape.`); };
  const check = IMAGE_FILES[file];
  if (!check) fail('it is not one of the image files the build knows');
  let api;
  try { api = check.load(source); } catch (error) { fail(`the file does not run: ${error.message}`); }
  if (!api) fail('it no longer exports its API');
  let ok = false;
  try { ok = check.ok(api); } catch (_) { ok = false; }
  if (!ok) fail('it no longer answers as 1.0.190 did');
  return source;
}

// The 1.0.190 SVG rasteriser (Convert a picture for one SVG, owner approval 2026-12-25) is cut out of legacy/index.html
// whole: the size bound, the parse, the allow-list of drawing elements and attributes, the local-reference rule, the
// pixel bounds, and the draw through an image on a canvas. An SVG is untrusted content and this function is the guard,
// so the cut must be 1.0.190's text letter for letter: any change to it stops the build.
const SVG_RASTERIZER_SHA256 = '6a4bf4035fdfa0e31ad0c6b94fc271953b19b28ebf69a262275e663686677048';
export function svgRasterizerSource(html) {
  const fail = why => { throw new Error(`build-app-ui: the 1.0.190 SVG rasteriser could not be cut out of legacy/index.html (${why}). Update svgRasterizerSource in scripts/build-app-ui.mjs to its new shape, and review the change as a change to a security guard.`); };
  const start = html.indexOf('async function officekitRasterizeSvg(file) {'), end = start < 0 ? -1 : html.indexOf('\n\n        function clearGenericImagePreview()', start);
  if (start < 0 || end < 0) fail('its start or end is missing');
  const source = html.slice(start, end);
  const sum = createHash('sha256').update(source.replace(/\r\n/g, '\n')).digest('hex');
  if (sum !== SVG_RASTERIZER_SHA256) fail(`it is not 1.0.190's text any more; its checksum is ${sum}`);
  try { new vm.Script(`(()=>{${source}\n})`); } catch (error) { fail(`the cut does not parse: ${error.message}`); }
  return source;
}
// The cut in a private scope. What its allow-list leaves is checked once more as it is written out to be drawn
// (ui/data/images.js svgHarden only removes or refuses); nothing else stands between the cut and the page.
export function svgCodeSource(html) {
  return `const OfficeKitSvgCode=(()=>{
class XMLSerializer{ serializeToString(root){ return new globalThis.XMLSerializer().serializeToString(globalThis.OfficeKitImages.svgHarden(root)); } }
${svgRasterizerSource(html)}
return Object.freeze({rasterize:officekitRasterizeSvg});
})();`;
}

// The Media Toolkit's rules (Phase D4) are cut from assets/officekit-media.js, whose page code is 1.0.190's DOM: the
// defaults, labels, choices and bounds of every operation, the local-default check, the task tiles, the format labels,
// the result verbs and the failure reasons. Each cut is run and asked what 1.0.190 answered; any change stops the build.
const MEDIA_CUTS = [
  ['  const kinds = [', '  const $ = id =>'],
  ['  const taskTiles = {', '  const kindForFile ='],
  ['  const RESULT_VERBS = ', '  function resultVerb()'],
  ['  const FAILURE_REASONS = ', '  // The shared done card'],
  ['  function validLocalDefault(', '  async function loadLocalDefaults()'],
];
const MEDIA_NAMES = 'kinds,mediaTypeForName,mediaTypeMatchesKind,defaults,settingLabels,choicesFor,boundsFor,taskTiles,variantLabels,tileForOperation,nounFor,formatLabel,RESULT_VERBS,FAILURE_REASONS,validLocalDefault';
export function mediaCodeSource(source) {
  const fail = why => { throw new Error(`build-app-ui: the Media Toolkit rules could not be cut out of assets/officekit-media.js (${why}). Update mediaCodeSource in scripts/build-app-ui.mjs to its new shape.`); };
  const parts = MEDIA_CUTS.map(([from, to]) => {
    const a = source.indexOf(from), b = a < 0 ? -1 : source.indexOf(to, a);
    if (a < 0 || b < 0) fail(`“${from.trim()}” … “${to.trim()}” is missing`);
    return source.slice(a, b);
  });
  const code = `let capabilities=null;\nconst operationById=id=>capabilities?capabilities.media.flatMap(m=>m.operations).find(o=>o.id===id)||null:null;\n${parts.join('\n')}`;
  let api;
  try { api = vm.runInNewContext(`(()=>{${code}\nreturn {setCapabilities:c=>{capabilities=c;},${MEDIA_NAMES}};})()`, {}); } catch (error) { fail(`the cut does not run: ${error.message}`); }
  let ok = false;
  try {
    api.setCapabilities({ media: [{ id: 'image', operations: [{ id: 'image-convert', formats: ['jpg', 'png', 'tif', 'gif'] }] }] });
    ok = api.defaults['image-optimize'].quality === 82 && api.defaults['video-fit-size'].targetBytes === 20000000 && api.settingLabels.targetBytes === 'Target size (MB)'
      && api.choicesFor('targetFormat', 'image-convert').join() === 'jpeg,png,tiff' && api.choicesFor('quality', 'video-optimize').join() === 'smaller,balanced,higher'
      && api.boundsFor('maxWidth', 'video-to-gif')[0] === 16 && api.boundsFor('targetLufs', 'audio-normalize')[2] === 0.1
      && api.taskTiles.image.length === 7 && api.taskTiles.video[6].verb === '' && api.tileForOperation('image-watermark-overlay').title === 'Watermark'
      && api.formatLabel('m4v', ['m4v', 'mov']) === 'MP4 (.m4v)' && api.formatLabel('m4v', ['mp4', 'm4v']) === 'M4V' && api.nounFor('audio', 2) === 'audio files'
      && api.RESULT_VERBS['video-to-gif'] === 'turned into GIFs' && api.FAILURE_REASONS.input_limit === 'Too large to process here.'
      && api.mediaTypeForName('a.MOV') === 'video/unknown' && api.mediaTypeMatchesKind('pdf', 'application/pdf')
      && api.validLocalDefault('image-resize', { maxWidth: 800, maxHeight: 600 }) && !api.validLocalDefault('image-resize', { maxWidth: 0 });
  } catch (_) { ok = false; }
  if (!ok) fail('it no longer answers as 1.0.190 did');
  return `const OfficeKitMediaCode=(()=>{\n${code}\nreturn Object.freeze({setCapabilities:c=>{capabilities=c;},${MEDIA_NAMES}});\n})();`;
}

// The Media Toolkit's preview rules are cut from assets/officekit-media-preview.js, whose thumbnails, panel and viewer
// are 1.0.190's DOM: which file types have a preview, the three sizes asked for, how a length reads, the check of the
// service's answer, and the line a file gets from it ("4032 × 3024 px", "3 pages", "password protected"). The page and
// the viewer are ui/wire/media.js. Each cut is run and asked what 1.0.190 answered; any change stops the build.
const MEDIA_PREVIEW_CUTS = [
  ['  const EXTENSIONS = {', '  const el = (tag'],
  ['  function parseBody(', '  function create('],
  ['    function describe(', '    const stageContent ='],
];
const MEDIA_PREVIEW_NAMES = 'SIZES,VIEWER_CACHE_LIMIT,DEFAULT_POSITION,MIN_SCALE,MAX_SCALE,NOTE,kindOf,formatDuration,parseBody,describe,detailText';
export function mediaPreviewCodeSource(source) {
  const fail = why => { throw new Error(`build-app-ui: the Media Toolkit preview rules could not be cut out of assets/officekit-media-preview.js (${why}). Update mediaPreviewCodeSource in scripts/build-app-ui.mjs to its new shape.`); };
  const code = MEDIA_PREVIEW_CUTS.map(([from, to]) => {
    const a = source.indexOf(from), b = a < 0 ? -1 : source.indexOf(to, a);
    if (a < 0 || b < 0) fail(`“${from.trim()}” … “${to.trim()}” is missing`);
    return source.slice(a, b);
  }).join('\n');
  let api;
  try { api = vm.runInNewContext(`(()=>{${code}\nreturn {${MEDIA_PREVIEW_NAMES}};})()`, {}); } catch (error) { fail(`the cut does not run: ${error.message}`); }
  let ok = false;
  try {
    const page = api.parseBody({ kind: 'pdf', width: 595, height: 842, contentType: 'image/png', dataBase64: 'AAAA', pageCount: 3, page: 2 }, 'pdf');
    ok = api.SIZES.thumb === 128 && api.SIZES.large === 512 && api.SIZES.viewer === 2048 && api.VIEWER_CACHE_LIMIT === 6 && api.DEFAULT_POSITION === 10 && api.MIN_SCALE === 0.05 && api.MAX_SCALE === 8
      && api.NOTE === 'Preview only; the original is not changed' && api.kindOf('IMG_1.HEIC') === 'image' && api.kindOf('a.mov') === 'video' && api.kindOf('notes.xyz') === 'other'
      && api.formatDuration(84.4) === '1:24' && api.formatDuration(728.2) === '12:08' && api.formatDuration(3725) === '1:02:05'
      && page.src === 'data:image/png;base64,AAAA' && page.pageCount === 3 && api.parseBody({ kind: 'image', width: 1, height: 1, contentType: 'image/svg+xml', dataBase64: 'AAAA' }, 'image') === null
      && api.parseBody({ kind: 'audio', durationSeconds: 2, peaks: [1, 100] }, 'audio').peaks.length === 2 && api.parseBody({ kind: 'audio', peaks: [101] }, 'audio') === null && api.parseBody({ kind: 'video' }, 'image') === null
      && api.describe({ name: 'a.pdf' }, { status: 'locked' }, '1 KB') === '1 KB · password protected' && api.describe({ name: 'a.jxl' }, { status: 'none' }, '1 KB') === '1 KB · preview unavailable'
      && api.describe({ name: 'a.png' }, { status: 'ready', width: 4032, height: 3024 }, '1 KB') === '1 KB · 4032 × 3024 px' && api.describe({ name: 'a.png' }, { status: 'loading' }, '1 KB') === '1 KB'
      && api.detailText('video', { width: 1920, height: 1080, durationSeconds: 84.4 }) === '1920 × 1080 · 1:24' && api.detailText('audio', { durationSeconds: 728.2 }) === '12:08'
      && api.detailText('pdf', { pageCount: 3 }) === '3 pages' && api.detailText('pdf', { pageCount: 1 }) === '1 page';
  } catch (_) { ok = false; }
  if (!ok) fail('it no longer answers as 1.0.190 did');
  return `const OfficeKitMediaPreviewCode=(()=>{\n${code}\nreturn Object.freeze({${MEDIA_PREVIEW_NAMES}});\n})();`;
}

// The 1.0.190 Privacy code (Phase D5) is cut out of legacy/index.html: the password client (its bounds, requests and
// response checks), the exact bit estimate, and the PII scan-report check and output name. Each cut is run and asked
// what 1.0.190 answered; a move or a change stops the build by name.
const PRIVACY_CUTS = [
  [/async function officekitReadApiResponse\(response\) \{[\s\S]*?\n {8}\}/, 'async function officekitReadApiResponse(response) {'],
  [/function createOfficekitPasswordClient\([\s\S]*?\n {8}\}/, 'function createOfficekitPasswordClient('],
  [/function officekitPasswordBits\(length, includeSymbols\) \{[\s\S]*?\n {8}\}/, 'function officekitPasswordBits(length, includeSymbols) {'],
  [/const OFFICEKIT_PII_TYPES = [^\n]*\n[\s\S]*?(?=\n {8}function officekitPiiStatus)/, 'const OFFICEKIT_PII_TYPES … officekitPiiValidateScan'],
  [/function officekitPiiFileType\(file\) \{[\s\S]*?(?=\n {8}function officekitPiiReset)/, 'function officekitPiiFileType … officekitPiiOutputFilename'],
  [/async function officekitWriteScreenshotClipboardImage\([\s\S]*?\n {8}\}/, 'async function officekitWriteScreenshotClipboardImage('],
];
const PRIVACY_NAMES = 'officekitWriteScreenshotClipboardImage,createOfficekitPasswordClient,officekitPasswordBits,officekitPiiValidateScan,officekitPiiFileType,officekitPiiOutputFilename,OFFICEKIT_PII_TYPES';
export function privacyCodeSource(html) {
  const fail = why => { throw new Error(`build-app-ui: the Privacy code could not be cut out of legacy/index.html (${why}). Update privacyCodeSource in scripts/build-app-ui.mjs to its new shape.`); };
  const code = PRIVACY_CUTS.map(([re, name]) => { const m = re.exec(html); if (!m) fail(`“${name}” is missing`); return m[0]; }).join('\n');
  let api;
  try { api = vm.runInNewContext(`${code}\n({${PRIVACY_NAMES}})`, { BigInt, Math, Number, Error, Object, URLSearchParams, JSON, Set, Array, String }); }
  catch (error) { fail(`the cut does not run: ${error.message}`); }
  let ok = false;
  try {
    const file = { name: 'notes.csv' };
    const match = { id: 'a'.repeat(24), type: 'email', label: 'Email address', confidence: 'high', value: 'a@b.co', location: 'Line 1' };
    const scan = { filename: 'notes.csv', format: 'CSV', matches: [match], page_count: null };
    let refused = false;
    try { api.officekitPiiValidateScan({ ...scan, matches: [{ ...match, type: 'cloud' }] }, file); } catch (_) { refused = true; }
    ok = Math.abs(api.officekitPasswordBits(20, true) - 127.4) < 0.1 && Math.abs(api.officekitPasswordBits(12, false) - 71.3) < 0.1
      && api.officekitPiiValidateScan(scan, file) === scan && refused && api.OFFICEKIT_PII_TYPES.has('ip_address')
      && api.officekitPiiOutputFilename(file, '', 'mask', 'text/csv') === 'notes-masked.csv'
      && api.officekitPiiOutputFilename({ name: 'scan.jpg' }, '', 'redact', 'image/png') === 'scan-redacted.png'
      && typeof api.officekitWriteScreenshotClipboardImage === 'function' && typeof api.createOfficekitPasswordClient({ fetchImpl: () => null, readResponse: () => null, apiUrl: p => p }).generatePassword === 'function';
  } catch (_) { ok = false; }
  if (!ok) fail('it no longer answers as 1.0.190 did');
  return code;
}

// The 1.0.190 System and Storage pages (Phase D5) are files of top-level declarations: their validation, summaries,
// plans and request helpers run unchanged in a private scope (their page halves are never called). The System overview
// exports its pure model. Each file is run and asked what 1.0.190 answered; a change stops the build by name.
const SYSTEM_FILES = {
  'officekit-system-tools.js': s => s.officekitSysAgo(30) === 'just now' && s.officekitSysAgo(7200) === '2 h ago' && s.officekitSysCount(1, 'item') === '1 item'
    && s.officekitSysExact({ a: 1 }, ['a']) && !s.officekitSysExact({ a: 1, b: 2 }, ['a']) && s.officekitSysMessage({ message: 'x'.repeat(301) }, 'f') === 'f',
  'officekit-startup.js': s => s.officekitStartupSummary([{ enabled: true }, { enabled: false }]) === '2 items · 1 on' && s.officekitStartupMaxItems === 500
    && s.officekitStartupSections[1][1] === 'All users · asks for your password',
  'officekit-security.js': s => s.officekitSecuritySummary([{ state: 'on' }, { state: 'off' }, { state: 'unknown' }]).text === 'protections are on. 1 needs attention. 1 couldn’t be read.'
    && s.officekitSecurityPanes.firewall === 'firewall' && s.officekitSecurityPanes.sip === null && s.officekitSecurityItems.length === 6,
  'officekit-system-overview.js': s => s.OfficeKitSystemOverview.formatDisk(152.4e9) === '152 GB' && s.OfficeKitSystemOverview.formatMemory(1.5 * 1024 ** 3) === '1.5 GB'
    && s.OfficeKitSystemOverview.buildTiles({ disk: { total_bytes: 100, used_bytes: 95 } }).disk.tone === 'warn' && s.OfficeKitSystemOverview.formatUptime(90061) === '1 day 1 h',
};
export function systemCodeSource(file, source) {
  const fail = why => { throw new Error(`build-app-ui: the 1.0.190 system code in assets/${file} could not be used (${why}). Update systemCodeSource in scripts/build-app-ui.mjs to its new shape.`); };
  const check = SYSTEM_FILES[file];
  if (!check) fail('it is not one of the system files the build knows');
  const helpers = file === 'officekit-system-tools.js' ? '' : readSystemTools();
  let scope;
  try {
    scope = vm.runInNewContext(`${helpers}\n${source}\n({${[...source.matchAll(/^(?:async )?(?:function|const|let) (\w+)/gm), ...helpers.matchAll(/^(?:async )?(?:function|const|let) (\w+)/gm)].map(m => m[1]).join(',')}})`,
      { Intl, Object, Number, Array, Set, Map, Error, JSON, Math, String, window: {}, globalThis: {} });
    if (file === 'officekit-system-overview.js') scope = { OfficeKitSystemOverview: vm.runInNewContext(`const w={};(function(window,document,module){${source}})(w,undefined,undefined);w.OfficeKitSystemOverview`, { Number, Math, String, Array, Object }) };
  } catch (error) { fail(`the file does not run: ${error.message}`); }
  let ok = false;
  try { ok = check(scope); } catch (_) { ok = false; }
  if (!ok) fail('it no longer answers as 1.0.190 did');
  return source;
}
// The 1.0.190 Files tools (Phase D5) are cut out of assets/officekit-file-tools.js: their bounds, number and date
// formats, checksum check, Find files lists, compare CSV, ZIP names, rename options and part sizes, with the state
// objects those read. The page halves are not cut. Each cut is run and asked what 1.0.190 answered; a move or a change
// stops the build by name.
const FILE_TOOL_CUTS = [
  ['  const PART_SIZES', '  const state = {'], ['  const bytesText', '  const sleep ='], ['  function checksumMatch', '  async function inspectFixExtension'],
  ['  const find = {', '  async function findRun'], ['  function findRows', '  function findRender'], ['  const COMPARE_CHIPS', '  async function compareChoose'],
  ['  const defaultZipName', '  async function zipChoose'], ['  const zipSafeName', '  async function zipRun'], ['  const rename = {', '  async function renameChoose'],
  ['  const split = {', '  async function splitChoose'], ['  const content = {', '  const contentSaveScroll'], ['  function contentChanges', '  async function contentRead'],
];
const FILE_TOOL_NAMES = 'PART_SIZES,MIN_PART_BYTES,MAX_PART_BYTES,AGE_CHOICES,ROW_PREVIEW_LIMIT,ARCHIVE_PAGE,ARCHIVE_PICK_LIMIT,bytesText,whenText,dayText,count,baseName,folderOf,checksumMatch,inspectDetails,permissionText,find,FIND_CHIPS,epochDay,findRows,findCount,COMPARE_CHIPS,compareCsv,defaultZipName,zipSafeName,rename,RENAME_MODES,CASE_CHOICES,CLASH_TEXT,renameOptions,content,CLICK_GUARD_MS,NOTICE_MS,BASIS_TEXT,GROUPS,MODEL_TEXT,contentReset,contentRow,contentChosen,contentClash,contentClashes,contentChanges,contentRestore,contentSummary,split,splitChunk';
export function fileToolsCodeSource(source) {
  const fail = why => { throw new Error(`build-app-ui: the Files tools code could not be cut out of assets/officekit-file-tools.js (${why}). Update fileToolsCodeSource in scripts/build-app-ui.mjs to its new shape.`); };
  const code = FILE_TOOL_CUTS.map(([from, to]) => {
    const a = source.indexOf(`\n${from}`), b = a < 0 ? -1 : source.indexOf(`\n${to}`, a + 1);
    if (a < 0 || b < 0) fail(`“${from.trim()}” … “${to.trim()}” is missing`);
    return source.slice(a + 1, b);
  }).join('\n');
  let api;
  try { api = vm.runInNewContext(`const global={officekitCsvFormulaGuard:v=>/^[=+\\-@]/.test(v)?"'"+v:v};\n${code}\n({${FILE_TOOL_NAMES}})`, { Number, Math, Date, String, Object, Array, Set, Error, Intl }); }
  catch (error) { fail(`the cut does not run: ${error.message}`); }
  let ok = false;
  try {
    const row = { sha256: 'ab'.repeat(32), sha512: 'cd'.repeat(64), md5: 'ef'.repeat(16) };
    Object.assign(api.rename, { mode: 'number', template: 'IMG-{n:3}', start: '7' });
    const seq = api.renameOptions();
    Object.assign(api.split, { choice: 'custom', customMb: '0.0005' });
    const tiny = api.splitChunk();
    api.split.choice = '25mb';
    api.find.report = { empty_files: [{ id: 'f1', name: 'a/b.txt', modified_at: '2026-01-02T00:00:00Z' }], counts: { empty_files: 1 } }; api.find.chip = 'empty-files';
    const found = api.findRows();
    ok = api.bytesText(1500) === '1.5 KB' && api.bytesText(12) === '12 bytes' && api.checksumMatch(row, 'AB'.repeat(32)).text === '✓ matches SHA-256'
      && api.checksumMatch(row, 'xyz').ok === false && seq.prefix === 'IMG-' && seq.digits === 3 && seq.start_num === 7 && seq.pattern_type === 'sequence'
      && tiny === null && api.splitChunk() === 25e6 && api.MAX_PART_BYTES === 4 * 1024 ** 3 - 1 && api.zipSafeName('a/b') === 'a-b.zip'
      && found.rows[0].cells[0] === 'b.txt' && found.rows[0].cells[1] === 'a' && api.findCount('empty-files') === 1
      && api.compareCsv({ files: [{ name: '=x', status: 'equal', left: { size_bytes: 1, modified_at: 'm' }, right: null }] }).startsWith('File,Status,')
      && api.compareCsv({ files: [{ name: '=x', status: 'equal', left: null, right: null }] }).includes("'=x,Same")
      && api.RENAME_MODES[0][1] === 'By content' && api.contentRow({ newName: 'a', group: 'random' }).on === true && api.contentRow({ newName: 'a', group: 'mismatch' }).on === false
      && api.contentClash({ on: true, newName: ' ' }) === 'invalid' && api.contentSummary({ skipped: { media: 2 }, nothing: 1 }).join('|') === '2 skipped: 2 audio and video|1 file had nothing to name it by and was left alone';
  } catch (_) { ok = false; }
  if (!ok) fail('it no longer answers as 1.0.190 did');
  return code;
}

// The 1.0.190 Storage & cleanup pages (Phase D5b) run whole, flows included: the storage analyser (with its Space map),
// Applications (on its own copy of the system-tools helpers) and the Files shell that holds Restore from Trash. Their
// page-drawing functions are re-pointed at the new window's hooks in the bundle. Each file is run and asked what 1.0.190
// answered; a change stops the build by name.
const STORAGE_FILES = {
  'officekit-storage.js': s => s.officekitStoragePlanLimit === 200 && s.officekitStorageChunks(Array.from({ length: 450 }, (_, i) => i)).length === 3
    && s.officekitStorageActionLabel([{ method: 'delete', sizeBytes: 2e9, group: 'xcode' }]) === 'Free 2 GB'
    && s.officekitStorageActionLabel([{ method: 'trash', sizeBytes: 2e9, group: 'duplicates' }]) === 'Move 2 GB to Trash'
    && s.officekitStorageActionLabel([{ method: 'delete', sizeBytes: 1e9, group: 'xcode' }, { method: 'trash', sizeBytes: 1e9, group: 'duplicates' }]) === 'Clean up 2 GB'
    && s.officekitStorageConfirmCopy([{ method: 'trash', sizeBytes: 1, group: 'duplicates' }]) === null
    && s.officekitStorageConfirmCopy([{ method: 'delete', sizeBytes: 1e9, group: 'xcode' }]).title === 'Delete 1 GB of caches?'
    && s.officekitStorageConfirmCopy([{ method: 'delete', sizeBytes: 1e9, group: 'xcode' }]).warning === 'Deleted caches can’t be put back.'
    && s.officekitStorageInUseKept('Deleted · 4 files in use kept · 2 changed today kept') === 4 && s.officekitStorageFreshKept('Deleted · 2 changed today kept') === 2
    && s.officekitStorageKeeper([{ path: '/a', createdAt: 2, modifiedAt: 2 }, { path: '/b', createdAt: 1, modifiedAt: 1 }]).path === '/b'
    && s.officekitStorageWarnings([{ group: 'claude-history', sizeBytes: 1 }])[0].text.startsWith('Past Claude sessions can’t be resumed'),
  'officekit-storage-map.js': s => { const r = s.officekitStorageSquarify([4, 1], 16, 9); return Math.abs(r.reduce((a, x) => a + x.w * x.h, 0) - 144) < 1e-6 && typeof s.officekitStorageMapTrail === 'function'; },
  'officekit-applications.js': s => s.officekitAppsPlanApps === 50 && s.officekitAppsPlanOrphans === 200 && s.officekitAppsStaleSeconds === 1500
    && s.officekitAppsPrimaryLabel({ apps: [1, 2], orphans: [] }) === 'Move 2 apps to Trash' && s.officekitAppsPrimaryLabel({ apps: [], orphans: [1] }) === 'Move leftovers to Trash'
    && s.officekitAppsConfirmCopy({ apps: [{ name: 'A' }], orphans: [] }).title === 'Move A to the Trash?' && !s.officekitAppsSelectable({ removable: true, apple: false, uninstaller: true }),
  'officekit-files.js': s => s.officekitTrashStates.restorable[0] === 'Restorable' && s.officekitTrashMaxRecords === 10000 && s.officekitTrashPageSize === 200
    && s.officekitTrashMessage({ status: 403 }, 'f') === 'Choose the items again.' && s.officekitTrashMessage({ status: 500 }, 'f') === 'f'
    && s.officekitInspectBytes(2000) === '2.0 KB' && s.officekitTrashReasons['name-taken'] === 'Name taken. Nothing was replaced.',
};
const STORAGE_HELPERS = { 'officekit-storage-map.js': 'officekit-storage.js', 'officekit-applications.js': 'officekit-system-tools.js' };
export function storageCodeSource(file, source) {
  const fail = why => { throw new Error(`build-app-ui: the 1.0.190 storage code in assets/${file} could not be used (${why}). Update storageCodeSource in scripts/build-app-ui.mjs to its new shape.`); };
  const check = STORAGE_FILES[file];
  if (!check) fail('it is not one of the storage files the build knows');
  const helpers = STORAGE_HELPERS[file] ? readFileSync(new URL(`../assets/${STORAGE_HELPERS[file]}`, import.meta.url), 'utf8') : '';
  let scope;
  try {
    scope = vm.runInNewContext(`${helpers}\n${source}\n({${[...source.matchAll(/^(?:async )?(?:function|const|let) (\w+)/gm)].map(m => m[1]).join(',')}})`,
      { Intl, Object, Number, Array, Set, Map, Error, JSON, Math, String, Date, Promise, window: {}, globalThis: {} });
  } catch (error) { fail(`the file does not run: ${error.message}`); }
  let ok = false;
  try { ok = check(scope); } catch (_) { ok = false; }
  if (!ok) fail('it no longer answers as 1.0.190 did');
  return source;
}

// The 1.0.190 Settings › Ergonomics file (Phase D6) runs whole in a private scope for its model: defaults, the native
// schema check, the status line, the step menus and "until tomorrow". Its page half finds no root and stays inert. It is
// run and asked what 1.0.190 answered; a change stops the build by name.
export function ergonomicsCodeSource(source) {
  const fail = why => { throw new Error(`build-app-ui: the 1.0.190 ergonomics code in assets/officekit-ergonomics.js could not be used (${why}). Update ergonomicsCodeSource in scripts/build-app-ui.mjs to its new shape.`); };
  let core;
  try {
    const window = {};
    vm.runInNewContext(source, { window, document: { readyState: 'complete', getElementById() { return null; }, addEventListener() {} }, TextEncoder, Date, JSON, Number, Math, Set, Array, Object, String });
    core = window.OfficeKitErgonomicsCore;
  } catch (error) { fail(`the file does not run: ${error.message}`); }
  if (!core) fail('it no longer exports OfficeKitErgonomicsCore');
  let ok = false;
  try {
    const d = core.defaults(), quiet = { ...d, quietHours: { enabled: true, startMinutes: 60, endMinutes: 60 } };
    const on = { ...d, eyes: { ...d.eyes, enabled: true } };
    ok = core.validate(d) && !core.validate(quiet) && d.breaks.intervalMinutes === 50 && d.eyes.intervalMinutes === 20 && d.water.intervalMinutes === 60
      && core.summary({ settings: d }).text === 'Off · switch on a reminder below'
      && core.summary({ settings: on, nextDue: [{ kind: 'eyes', seconds: 600 }] }).text === 'On · Rest your eyes in 10 min · active time only'
      && core.summary(null).text === 'Checking reminders…'
      && core.STEPS['eyes.intervalMinutes'].values.join() === '10,15,20,30,45,60,90,120' && core.STEPS.quiet.values.length === 48
      && core.stepOptions('eyes.intervalMinutes', 25).some(o => o.custom && o.label === 'Custom: 25 min')
      && core.formatSeconds(90) === '1 min 30 s' && core.clockLabel(1320) === '10:00 PM' && core.motionText.ready === 'Calibrated ·'
      && new Date(core.nextMorning(new Date(2026, 0, 1, 23, 0).getTime(), d)).getHours() === 8;
  } catch (_) { ok = false; }
  if (!ok) fail('it no longer answers as 1.0.190 did');
  return source;
}

// The 1.0.190 invoice workbench (Phase D6b) runs whole: its view and its flows are one closure (create(deps)), the same
// code 1.0.190 shipped and tests/invoices-ui.test.mjs covers. It is run and asked what 1.0.190 answered (money format,
// statuses, kinds, the launcher destinations); a change stops the build by name.
export function invoiceCodeSource(source) {
  const fail = why => { throw new Error(`build-app-ui: the 1.0.190 invoice workbench in assets/officekit-slice-invoices.js could not be used (${why}). Update invoiceCodeSource in scripts/build-app-ui.mjs to its new shape.`); };
  const window = { addEventListener() {}, OfficeKitExtensions: { register(d) { window.registered = d; } } };
  try { vm.runInNewContext(source, { window, Object, Array, Number, Math, String, Date, JSON, Map, Set, Promise, Error }); }
  catch (error) { fail(`the file does not run: ${error.message}`); }
  const api = window.OfficeKitInvoices, dest = window.registered && window.registered.destinations;
  if (!api || typeof api.create !== 'function') fail('it no longer exports OfficeKitInvoices.create');
  let ok = false;
  try {
    let n = 0; const uuid = () => `u${++n}`;
    const usd = api.currencyPreset('USD', uuid), inr = api.currencyPreset('INR', uuid), h = api.helpers;
    const business = api.newBusiness(uuid);
    const kinds = { invoice_proforma: 'proforma', invoice_receipt: 'receipt', invoice_credit_note: 'credit_note', invoice_purchase_order: 'purchase_order', invoice_packing_slip: 'packing_slip', invoice_expense_report: 'expense_report' };
    ok = api.formatMoney('1234.5', usd) === '$1,234.50' && api.formatMoney('-1234567.5', inr) === '₹−12,34,567.50' && api.presets.length === 12
      && business.templates[0].layout === 'Classic' && business.currencies[0].code === 'USD' && business.tax_profiles[0].name === 'No tax'
      && h.statusLabel({ status: 'Partially paid', kind: 'invoice' }, '2026-12-20') === 'Part paid' && h.statusTone({ status: 'Partially paid', kind: 'invoice' }) === 'part'
      && h.statusLabel({ status: 'Overdue', kind: 'invoice', draft: { due_date: '2026-12-18' } }, '2026-12-20') === 'Overdue 2 days'
      && h.docGroup({ state: 'issued', kind: 'invoice', status: 'Paid' }) === 'paid' && h.docGroup({ state: 'issued', kind: 'purchase_order' }) === 'purchasing'
      && h.nextStep({ state: 'draft', kind: 'invoice' }) === 'Issue' && h.shortDate('2026-03-04', '2026-12-20') === '4 Mar'
      && h.taxSentence({ name: 'GST', inclusive: false, rows: [{ label: 'GST', rate: '18' }] }) === 'GST 18%, added on top'
      && dest.invoice_manager.tab === 'invoices' && !dest.invoice_manager.preset && dest.invoice_amount_in_words.preset.setting === 'amount_in_words'
      && Object.entries(kinds).every(([id, kind]) => dest[id].preset.newKind === kind);
  } catch (_) { ok = false; }
  if (!ok) fail('it no longer answers as 1.0.190 did');
  return source;
}

// The 1.0.190 invoice stylesheet ran on a page of its own; two of its rules were page-wide (.mono, [aria-invalid]). In
// the one-page app they would reach every tool, so they are scoped to the Invoices page; a move stops the build by name.
const INVOICE_CSS_SCOPES = ['.mono{', '[aria-invalid="true"]{'];
export function invoiceCssSource(css) {
  let out = css;
  for (const rule of INVOICE_CSS_SCOPES) {
    const at = out.indexOf(`\n${rule}`);
    if (at < 0 || out.indexOf(`\n${rule}`, at + 1) >= 0) throw new Error(`build-app-ui: the 1.0.190 invoice stylesheet in assets/officekit-slice-invoices.css could not be used (its page-wide rule ${rule}…} moved). Update invoiceCssSource in scripts/build-app-ui.mjs to its new shape.`);
    out = `${out.slice(0, at + 1)}.ok-invoices ${out.slice(at + 1)}`;
  }
  return out;
}

// The 1.0.190 push-to-talk code (Phase F): the dictation stores (personal dictionary, suggestions, smart preferences,
// per-app modes, the hotkey preference), the stored custom hotkey reader, the key codes, the model table, and the
// vocabulary and "how it was made" records, cut from legacy/index.html. The cut is run and asked what 1.0.190 answered;
// a change stops the build by name.
const DICTATION_CUTS = [
  [/function createOfficeKitDictationDictionary\(storage\) \{[\s\S]*?\n {8}\}/, 'function createOfficeKitDictationDictionary(storage) {'],
  [/function createOfficeKitDictationSuggestions\(storage\) \{[\s\S]*?\n {8}\}/, 'function createOfficeKitDictationSuggestions(storage) {'],
  [/function createOfficeKitDictationSmartPreferences\(storage\) \{[\s\S]*?\n {8}\}/, 'function createOfficeKitDictationSmartPreferences(storage) {'],
  [/function createOfficeKitDictationAppModes\(storage\) \{[\s\S]*?\n {8}\}/, 'function createOfficeKitDictationAppModes(storage) {'],
  [/function createDictationHotkeyPreference\(storage\) \{[\s\S]*?\n {8}\}/, 'function createDictationHotkeyPreference(storage) {'],
  [/function readStoredCustomHotkey\(\) \{[\s\S]*?\n {8}\}/, 'function readStoredCustomHotkey() {'],
  [/const macDictationKeyCodes = Object\.freeze\(\{[\s\S]*?\n {8}\}\);/, 'const macDictationKeyCodes = Object.freeze({'],
  [/const DICTATION_MODEL_DETAILS = Object\.freeze\(\{[\s\S]*?\n {8}\}\);/, 'const DICTATION_MODEL_DETAILS = Object.freeze({'],
  [/function dictationVocabularyTerms\(entries\) \{[\s\S]*?\n {8}\}/, 'function dictationVocabularyTerms(entries) {'],
  [/function dictationWordList\(entries\) \{[\s\S]*?\n {8}\}/, 'function dictationWordList(entries) {'],
  [/function dictationStepsRecord\(payload, result\) \{[\s\S]*?\n {8}\}/, 'function dictationStepsRecord(payload, result) {'],
  [/function dictationCaptureRecord\(payload\) \{[\s\S]*?\n {8}\}/, 'function dictationCaptureRecord(payload) {'],
  [/function dictationFailureRecord\(kind, message, payload\) \{[\s\S]*?\n {8}\}/, 'function dictationFailureRecord(kind, message, payload) {'],
];
// The three models added after 1.0.190 (FluidAudio 0.18.8, 2026-12-25). legacy/index.html is 1.0.190's page and stays as
// it was, so their rows join its model table here. ui/proto/parity-settings.js (SM) says the same about each, and
// tests/app-speech-models.test.mjs holds the two together and against the ids in src-tauri/src/dictation.rs.
export const DICTATION_MORE_MODELS = Object.freeze({
  parakeet_unified_en: { translateEnglish: false, languages: 'English', fit: '', footprint: 'About 709 MB on disk after setup, including a 100 MB dictionary model · Apple Silicon',
    license: 'Model: NVIDIA Parakeet Unified English 0.6B, converted to Core ML by FluidInference. Licensed by NVIDIA Corporation under the NVIDIA Open Model License (nvidia.com/en-us/agreements/enterprise-software/nvidia-open-model-license). Quality varies by accent, microphone and background noise.' },
  sensevoice_small: { translateEnglish: false, languages: 'Mandarin, Cantonese, English, Japanese and Korean', fit: '', footprint: '240 MB model download · Apple Silicon',
    license: 'Model: SenseVoiceSmall by FunAudioLLM / FunASR, Alibaba Group (huggingface.co/FunAudioLLM/SenseVoiceSmall), converted to Core ML by FluidInference. License: FunASR Model Open Source License Agreement v1.1. Quality varies by language, accent, microphone and background noise.' },
  nemotron_3_5_asr: { translateEnglish: false, languages: '28 languages', fit: '', footprint: '665 MB model download · Apple Silicon',
    license: 'Model: Nemotron 3.5 ASR Streaming 0.6b by NVIDIA Corporation, converted to Core ML by FluidInference. License: OpenMDW-1.1 (openmdw.ai/license/1-1). Quality varies by language, accent, microphone and background noise.' },
  tinyasr: { translateEnglish: false, languages: '73 languages, one at a time', fit: '', footprint: '30 to 40 MB model download for each language pack',
    license: 'Model: TinyASR by dkaraush (github.com/dkaraush/tinyasr). License: Apache License 2.0. Quality varies by language, accent, microphone and background noise.' },
});
export const DICTATION_API = '{dictionary:s=>createOfficeKitDictationDictionary(s),suggestions:s=>createOfficeKitDictationSuggestions(s),smart:s=>(dictationSmartPreferencesStore=createOfficeKitDictationSmartPreferences(s)),appModes:s=>createOfficeKitDictationAppModes(s),hotkeyPref:s=>createDictationHotkeyPreference(s),customHotkey:readStoredCustomHotkey,KEYCODES:macDictationKeyCodes,MODELS:Object.freeze({...DICTATION_MODEL_DETAILS,...' + JSON.stringify(DICTATION_MORE_MODELS) + '}),vocabulary:dictationVocabularyTerms,words:dictationWordList,steps:dictationStepsRecord,failure:dictationFailureRecord}';
export function dictationCodeSource(html) {
  const fail = why => { throw new Error(`build-app-ui: the 1.0.190 dictation code in legacy/index.html could not be used (${why}). Update dictationCodeSource in scripts/build-app-ui.mjs to its new shape.`); };
  const cuts = DICTATION_CUTS.map(([re, label]) => { const found = re.exec(html); if (!found) fail(`no "${label}"`); return found[0]; }).join('\n');
  const memory = () => { const m = new Map(); return { getItem: k => (m.has(k) ? m.get(k) : null), setItem: (k, v) => m.set(k, String(v)), removeItem: k => m.delete(k) }; };
  const storage = memory();
  let api;
  try { api = vm.runInNewContext(`const window={localStorage:store};let dictationSmartPreferencesStore=null;${cuts};(${DICTATION_API})`, { store: storage, Date, JSON, Object, Array, Number, Math, String, Error, Set, Map, RegExp }); }
  catch (error) { fail(`the cut does not run: ${error.message}`); }
  let ok = false;
  try {
    const d = api.dictionary(memory());
    d.add('office kit', 'OfficeKit'); d.add('', 'Kubernetes');
    const words = api.words(d.list()), vocab = api.vocabulary(d.list());
    const smart = api.smart(memory()).all();
    const modes = api.appModes(memory()); modes.remember('com.tinyspeck.slackmacgap', 'Slack'); modes.setChoice('com.tinyspeck.slackmacgap', 'smart', 'off');
    const pref = api.hotkeyPref(memory()); pref.setEnabled(true);
    storage.setItem('officekit.dictation.custom-hotkey', JSON.stringify({ keyCode: 2, modifierMask: 3, label: 'Control + Option + D' }));
    const custom = api.customHotkey();
    storage.setItem('officekit.dictation.custom-hotkey', JSON.stringify({ keyCode: 2, modifierMask: 0, label: 'D' }));
    const steps = api.steps({ text: 'um hello', capture: { recorded_seconds: 2, speech_seconds: 1, had_speech: true, level_db: -20 } }, { steps: { after_smart: 'hello', dictionary_changes: [], rules_text: 'hello', polished: true }, delivery_status: 'paste-requested-clipboard-retained' });
    const failed = api.failure('no-speech', 'Nothing heard', {});
    ok = words.join() === 'Kubernetes' && vocab.join() === 'OfficeKit,Kubernetes'
      && JSON.stringify(smart) === '{"smartCleanup":true,"appContext":true,"fieldText":false,"fasterResults":true,"fixGrammar":false,"rawAudio":false,"readySound":false,"keepMicReadySeconds":2,"askWhenCallEnds":true,"appleSummary":true}'
      && JSON.stringify(modes.nativeModes()) === '{"com.tinyspeck.slackmacgap":{"smart":false}}' && pref.shouldEnable() === true
      && custom && custom.keyCode === 2 && custom.modifierMask === 3 && api.customHotkey() === null
      && api.KEYCODES.KeyD === 2 && api.KEYCODES.F13 === 105 && api.MODELS.whisper_medium.translateEnglish === true && api.MODELS.parakeet_v3.translateEnglish !== true
      && Object.keys(DICTATION_MORE_MODELS).every(id => api.MODELS[id].footprint && api.MODELS[id].license)
      && steps.heard === 'um hello' && steps.afterSmart === 'hello' && steps.delivery === 'paste-requested-clipboard-retained' && steps.settings.smartCleanup === true
      && failed.failure.kind === 'no-speech' && failed.heard === '';
  } catch (_) { ok = false; }
  if (!ok) fail('the cut no longer answers as 1.0.190 did');
  return cuts;
}

// The 1.0.190 Settings models (Phase F): first-run setup's permission, tool and speech-model model
// (assets/officekit-setup.js) and the global desktop helpers (assets/officekit-global-desktop.js: shortcut labels, the
// skip list and retention checks, the window layouts) run whole in a private scope; their page halves find no document.
// Each is run and asked what 1.0.190 answered; a change stops the build by name.
// The settings list ⌘K, the launcher and the inventory share (assets/officekit-settings-index.js, pure JSON after its
// one assignment). Parsed here, so a broken list stops the build by name instead of leaving ⌘K without settings.
export function settingsIndexSource(file) {
  const fail = why => { throw new Error(`build-app-ui: the settings list in assets/officekit-settings-index.js could not be used (${why}). Update settingsIndexSource in scripts/build-app-ui.mjs to its new shape.`); };
  const m = /window\.OFFICEKIT_SETTINGS_INDEX\s*=\s*(\{[\s\S]*\});\s*$/.exec(file);
  if (!m) fail('no window.OFFICEKIT_SETTINGS_INDEX = {…}; at the end');
  let data; try { data = JSON.parse(m[1]); } catch (error) { fail(`not JSON: ${error.message}`); }
  const cats = data && data.categories && Object.keys(data.categories);
  if (!cats || cats.join() !== 'general,storage,permissions,agents,clipboard,launcher,screenshots,dictation,windows,ergonomics') fail('its categories changed');
  if (!Array.isArray(data.settings) || data.settings.length < 100 || !Array.isArray(data.features)) fail('its settings or features are missing');
  for (const e of data.settings) if (!e.id || !e.label || !cats.includes(e.category) || !Array.isArray(e.keywords || [])) fail(`entry ${e.id || '?'} is incomplete`);
  return JSON.stringify(data);
}

export function settingsCodeSource(setup, desktop, agents) {
  const fail = (name, why) => { throw new Error(`build-app-ui: the 1.0.190 settings code in assets/${name} could not be used (${why}). Update settingsCodeSource in scripts/build-app-ui.mjs to its new shape.`); };
  const doc = { readyState: 'complete', getElementById() { return null; }, querySelector() { return null; }, querySelectorAll() { return []; }, addEventListener() {}, removeEventListener() {}, dispatchEvent() {} };
  let g;
  try { g = { document: doc, addEventListener() {}, location: { search: '' }, navigator: { webdriver: true } }; vm.runInNewContext(setup, { window: g, CustomEvent: class {}, URLSearchParams, Promise, Object, Array, String, Number, Math, Date, JSON, setTimeout, clearTimeout }); }
  catch (error) { fail('officekit-setup.js', `the file does not run: ${error.message}`); }
  const S = g.officekitSetup;
  let ok = false;
  try {
    ok = !!S && S.PERMISSIONS.map(p => p.id).join() === 'microphone,accessibility,screen,calendar' && S.PERMISSIONS[3].status === 'calendar_permission_status'
      && S.MODELS[0].id === 'parakeet_v3' && S.accessAction('microphone') === 'allow' && S.accessAction('screen') === null
      && S.modelSummary({ state: 'preparing', progress: { fraction: 0.5, bytes_downloaded: 100e6, bytes_total: 200e6 } }).text === 'Downloading… 50% · 100 of 200 MB'
      && S.modelSummary({ state: 'installed' }).ready === true && typeof S.setDictationShortcut === 'function' && typeof S.readTools === 'function';
  } catch (_) { ok = false; }
  if (!ok) fail('officekit-setup.js', 'it no longer answers as 1.0.190 did');
  const w = { __TAURI__: undefined, localStorage: null };
  try { vm.runInNewContext(desktop, { window: w, document: doc, macDictationKeyCodes: { KeyV: 9, KeyS: 1, Space: 49 }, Object, Array, String, Number, Set, Map, Math, Date, JSON, Promise }); }
  catch (error) { fail('officekit-global-desktop.js', `the file does not run: ${error.message}`); }
  const D = w.officekitGlobalDesktop;
  ok = false;
  try {
    ok = !!D && D.shortcutLabel({ keyCode: 9, modifierMask: 10 }) === '⌥⌘V' && D.shortcutLabel({ keyCode: 49, modifierMask: 3 }) === '⌃⌥Space'
      && D.parseRetention(10, 1).error === 'Keep between 50 and 5000 clips.' && D.parseRetention(500, 400).error === 'Keep history for 1 to 365 days.'
      && D.parseSkipList('com.apple.Safari\ncom.apple.safari').ids.length === 1 && /not a valid app id/.test(D.parseSkipList('bad id!').error)
      && D.windowLayouts.length === 41 && D.windowLayoutGroups.length > 0;
  } catch (_) { ok = false; }
  if (!ok) fail('officekit-global-desktop.js', 'it no longer answers as 1.0.190 did');
  const a = {};
  try { vm.runInNewContext(agents, { window: a, Object, Array, String, JSON, Promise, Set, Error }); }
  catch (error) { fail('officekit-agents.js', `the file does not run: ${error.message}`); }
  const A = a.OfficeKitAgents;
  ok = false;
  try {
    ok = !!A && A.GROUP_IDS.join() === 'pdf,image,calc,privacy,dev,system' && A.CLIENTS.join() === 'claude-code,claude-desktop,cursor,codex'
      && A.clientConfig('claude-code', "/A/it's").text === "claude mcp add officekit -- '/A/it'\\''s' --agent-mcp"
      && A.enabledGroups({ tools: ['pdf', 'nope'] }).join() === 'pdf' && A.enabledGroups({}).length === 6
      && JSON.stringify(A.withTools({ allowed_dirs: ['/x'], output_dir: '/o' }, ['dev', 'pdf'])) === '{"version":1,"tools":["pdf","dev"],"allowed_dirs":["/x"],"output_dir":"/o"}'
      && A.skillMessage('outdated') === 'Installed, an update is available' && A.folderLabel('/Users/me/Documents') === 'Documents';
  } catch (_) { ok = false; }
  if (!ok) fail('officekit-agents.js', 'it no longer answers as 1.0.190 did');
  return { setup, desktop, agents };
}

// The 1.0.190 tour (Phase G) runs whole in a private scope for one answer: should it start by itself at launch (a fresh
// install, a new major.minor version, never after "Don't show on start" in the same one, never under automation). Its
// page half finds no page to draw on. Asked what 1.0.190 answered; a change stops the build by name.
export const TOUR_KEYS = Object.freeze({ seen: 'officekit.tour.seen_v1', version: 'officekit.tour.version', dont: 'officekit.tour.dont_show' });
export function tourCodeSource(source) {
  const fail = why => { throw new Error(`build-app-ui: the 1.0.190 tour in assets/officekit-tour.js could not be used (${why}). Update tourCodeSource in scripts/build-app-ui.mjs to its new shape.`); };
  const ask = (stored, { version = '1.0.190', search = '', webdriver = false } = {}) => {
    const win = { location: { search }, addEventListener() {} };
    const doc = { readyState: 'loading', getElementById: id => (id === 'app-build-version' ? { textContent: `Version ${version}` } : null), querySelector() { return null; } };
    const ls = { getItem: k => (Object.hasOwn(stored, k) ? stored[k] : null), setItem() {}, removeItem() {} };
    vm.runInNewContext(`(function(window,document,navigator,localStorage){${source}\n})(win,doc,nav,ls)`, { win, doc, nav: { webdriver }, ls, URLSearchParams, setTimeout() {} });
    return win.OfficeKitTour.shouldAutoStart();
  };
  let ok = false;
  try {
    const K = TOUR_KEYS;
    ok = ask({}) === true && ask({ [K.seen]: 'true', [K.version]: '1.0.180' }) === false && ask({ [K.seen]: 'true', [K.version]: '1.0.120' }, { version: '1.1.0' }) === true
      && ask({ [K.dont]: 'true', [K.seen]: 'true', [K.version]: '1.0.1' }) === false && ask({}, { webdriver: true }) === false
      && ask({ [K.seen]: 'true', [K.version]: '1.0.190' }, { search: '?tour=auto', webdriver: true }) === true && ask({}, { search: '?tour=off' }) === false;
  } catch (error) { fail(`the file does not run: ${error.message}`); }
  if (!ok) fail('it no longer answers as 1.0.190 did');
  return source;
}

// The 1.0.190 audio code (Phase D6): the transcript History store and the "How it was made" helpers are cut from
// legacy/index.html; the audio tools' model (assets/officekit-audio-tools.js) and the saved-meeting card's driver
// (assets/officekit-meeting-card.js) run whole, their page halves inert (no document). Each is run and asked what 1.0.190
// answered; a change stops the build by name.
const AUDIO_CUTS = [
  [/function createOfficeKitDictationHistory\(storage, [\s\S]*?(?=\n {8}function createDictationHotkeyPreference\()/, 'function createOfficeKitDictationHistory(storage, … }'],
  [/function dictationHistoryWhen\(date\) \{[\s\S]*?\n {8}\}/, 'function dictationHistoryWhen(date) {'],
  [/function dictationWordDiff\(before, after\) \{[\s\S]*?\n {8}\}/, 'function dictationWordDiff(before, after) {'],
  [/const DICTATION_DELIVERY_LABELS = Object\.freeze\(\{[\s\S]*?\n {8}\}\);/, 'const DICTATION_DELIVERY_LABELS = Object.freeze({'],
  [/const DICTATION_LOSS_RATIO = [\s\S]*?(?=\n {8}function showDictationHistoryDetail\()/, 'const DICTATION_LOSS_RATIO … function dictationFailureSummary'],
  [/const dictationHotkeyLabels = Object\.freeze\(\{[\s\S]*?\n {8}\}\);/, 'const dictationHotkeyLabels = Object.freeze({'],
  [/function dictationHotkeyLabel\(key, customBinding = null\) \{[\s\S]*?\n {8}\}/, 'function dictationHotkeyLabel(key, customBinding = null) {'],
];
export const AUDIO_NAMES = 'createOfficeKitDictationHistory,dictationHistoryWhen,dictationWordDiff,DICTATION_DELIVERY_LABELS,DICTATION_FAILURE_LABELS,dictationWordCount,dictationLostWords,dictationLevels,dictationLossLevel,dictationFailureSummary,dictationHotkeyLabel';
export function audioCodeSource(html, audioTools, meetingCard) {
  const fail = (where, why) => { throw new Error(`build-app-ui: the 1.0.190 audio code in ${where} could not be used (${why}). Update audioCodeSource in scripts/build-app-ui.mjs to its new shape.`); };
  const cuts = AUDIO_CUTS.map(([re, label]) => { const found = re.exec(html); if (!found) fail('legacy/index.html', `no "${label}"`); return found[0]; }).join('\n');
  const memory = () => { const m = new Map(); return { getItem: k => (m.has(k) ? m.get(k) : null), setItem: (k, v) => m.set(k, String(v)), removeItem: k => m.delete(k) }; };
  let api;
  try { api = vm.runInNewContext(`${cuts};({${AUDIO_NAMES}})`, { Date, JSON, Object, Array, Number, Math, String, Error, Uint16Array, Uint32Array, Set }); }
  catch (error) { fail('legacy/index.html', `the cut does not run: ${error.message}`); }
  let ok = false;
  try {
    let n = 0;
    const h = api.createOfficeKitDictationHistory(memory(), () => `id${++n}`, () => '2026-12-20T10:00:00.000Z');
    h.add('hello there', 'meeting', undefined, { tool: 'voice' });
    h.add('', 'push-to-talk', { heard: '', failure: { kind: 'no-speech', message: 'x' }, capture: { recordedSeconds: 3.1, speechSeconds: 0, hadSpeech: false, levelDb: -52 } });
    const list = h.list();
    const rejects = (() => { try { h.add('', 'audio-file'); return false; } catch (e) { return e.message === 'Transcript cannot be saved to history.'; } })();
    ok = list.length === 2 && list[1].tool === 'voice' && list[0].id === 'id2' && rejects && h.remove('id1').length === 1
      && api.dictationFailureSummary(list[0]) === 'Nothing was transcribed. Recorded 3.1 s, loudest level -52 dB.'
      && api.DICTATION_FAILURE_LABELS['capture-error'] === 'Capture error' && api.DICTATION_DELIVERY_LABELS['paste-requested-clipboard-retained'] === 'Pasted'
      && api.dictationWordDiff('a b', 'a c').map(t => t.kind).join() === 'same,added,removed'
      && api.dictationHotkeyLabel('right_option') === 'Right Option' && api.dictationHotkeyLabel('custom', { label: '⌃D' }) === '⌃D' && api.dictationHotkeyLabel('zz') === 'Left Option'
      && api.dictationLossLevel({ text: 'one', steps: { heard: 'one two three four five six', afterSmart: 'one', rulesText: 'one', dictionaryChanges: [] } }) === 'smart';
  } catch (_) { ok = false; }
  if (!ok) fail('legacy/index.html', 'the cut no longer answers as 1.0.190 did');
  const run = (source, name) => { const root = {}; try { vm.runInNewContext(source, { window: root, Object, Array, Number, Math, String, Date, JSON, Map, Set, Promise, Intl }); } catch (error) { fail(`assets/${name}`, `the file does not run: ${error.message}`); } return root; };
  const audio = run(audioTools, 'officekit-audio-tools.js').OfficeKitAudio;
  ok = false;
  try {
    const native = { desktop: true, model: { state: 'missing', model: 'Parakeet v3' }, microphone: 'granted', accessibility: 'denied', screen: 'denied', source: 'dual' };
    ok = !!audio && audio.setupSteps('meeting', 'record', native).map(s => s.id).join() === 'model,microphone,screen'
      && audio.setupSteps('voice', 'record', native).find(s => s.id === 'accessibility').required === false
      && audio.readyLine('voice', 'record', { ...native, model: { state: 'ready', model: 'Parakeet v3' } }, { language: 'English' }).parts.join(' · ') === 'Ready · Parakeet v3 · English · Microphone'
      && audio.historyKind({ source: 'meeting', tool: 'voice' }) === 'RECORDING' && audio.historyKind({ source: 'audio-file' }) === 'FILE'
      && audio.coachingSummary({ corrections: [{ said: 'a', better: 'b', times: 2 }], fillerWords: 3, recognizedWords: 100, paceWpm: 140 }).tips === 2
      && audio.clockText(3725) === '1:02:05' && audio.durationText(90) === '2 min'
      && audio.sourceWarning({ microphone: 'ok', system: 'missing' }, 'meeting').source === 'system' && audio.sourceWarning({ microphone: 'ok', system: 'ok' }, 'meeting') === null
      && audio.interruptedText({ owner: 'meeting', startedAt: 0, seconds: 600 }).detail === '10 minutes are safe on this Mac.'
      && audio.readDrafts().length === 0 && audio.writeDraft(1, 'x') === false && audio.draftOf({ id: 'a' }) === null;
  } catch (_) { ok = false; }
  if (!ok) fail('assets/officekit-audio-tools.js', 'it no longer answers as 1.0.190 did');
  const card = run(meetingCard, 'officekit-meeting-card.js').OfficeKitMeetingCard;
  ok = false;
  try {
    ok = !!card && card.summaryFrom('## Summary\n- One\n- Two\n- Three\n') === 'One. Two.' && card.actionItemsFrom('## Action Items\n- [ ] a\n- [ ] b') === 2
      && card.wordsIn('[11:42] Others: two words') === 2 && card.titleFor(' Standup ', 0) === 'Standup' && card.minutesOf(30) === 1 && typeof card.create === 'function';
  } catch (_) { ok = false; }
  if (!ok) fail('assets/officekit-meeting-card.js', 'it no longer answers as 1.0.190 did');
  return { cuts, audioTools, meetingCard };
}

// The side windows (Phase H: Quick controls, the Live Workspace, the meeting card, the reminder) are separate pages with
// one stylesheet, officekit-side.css: the prototype's fonts, its light and dark colour tokens and a few primitives (icons,
// buttons, links, switches, segments) cut from ui/proto/base.css, then ui/side-windows.css. Dark follows the window's
// data-theme, or the system when the window sets none. A moved block stops the build by name.
const SIDE_PRIMITIVES = ['svg.i{', '.link{', '.link:hover{', '.link.acc{', '.kc{', '.seg{', '.seg button{', '.seg button[aria-pressed=true]{', '.btn{', '.btn:hover{', '.btn:active{',
  '.btn svg{', '.btn.primary{', '.btn.primary:hover{', '.btn[disabled]{', '.chip-n{', '.sw{', '.sw::after{', '[aria-checked=true]>.sw,', '[aria-checked=true]>.sw::after,'];
export function sideWindowCssSource(base, side) {
  const fail = why => { throw new Error(`build-app-ui: the side-window stylesheet could not be built from ui/proto/base.css (${why}). Update sideWindowCssSource in scripts/build-app-ui.mjs to its new shape.`); };
  const block = head => { const at = base.indexOf(`\n${head}\n`); const end = at < 0 ? -1 : base.indexOf('\n}', at); if (at < 0 || end < 0) fail(`no "${head}" block`); return base.slice(at + head.length + 2, end); };
  const light = block(':root{'), dark = block('[data-theme=dark]{');
  if (!/--accent:/.test(light) || !/--accent:/.test(dark)) fail('the token blocks have no --accent');
  const lines = base.split('\n');
  const rules = SIDE_PRIMITIVES.map(p => { const line = lines.find(l => l.startsWith(p)); if (!line) fail(`no "${p}" rule`); return line; });
  if (!side.trim()) fail('ui/side-windows.css is empty');
  return `:root{\n${light}\n}\n[data-theme=dark]{\n${dark}\n}\n@media (prefers-color-scheme:dark){:root:not([data-theme]){${dark.replace(/\n\s*/g, '')}}}\n${rules.join('\n')}\n${side}`;
}

// The 1.0.190 Screenshot Editor (Phase H) runs whole: its page code in legacy/index.html (from the client block to
// bindScreenshotEditor), the preview render from officekit-workspace.js and the five officekit-screenshot*.js modules,
// in one private scope, on 1.0.190's own markup ids (ui/wire/screenshot.js lays them out in the prototype's look). The
// pure halves are run and asked what 1.0.190 answered; the modules must still export what the page calls. A change stops
// the build by name.
export const SCREENSHOT_MODULES = ['officekit-screenshot.js', 'officekit-screenshot-remove-bg.js', 'officekit-screenshot-frame.js', 'officekit-screenshot-autocrop.js', 'officekit-screenshot-text.js'];
const SCREENSHOT_EXPORTS = {
  'officekit-screenshot.js': ['officekitBindScreenshotObjects', 'officekitRefreshScreenshotObjectSelection', 'officekitRenderScreenshotCrop', 'officekitRepositionScreenshotLayers', 'officekitShowScreenshotHint'],
  'officekit-screenshot-remove-bg.js': ['officekitScreenshotRemoveBackground'],
  'officekit-screenshot-frame.js': ['officekitScreenshotFrameOperation', 'officekitRenderScreenshotFrame'],
  'officekit-screenshot-autocrop.js': ['officekitAutoCropScreenshot', 'officekitScreenshotChoosePanel'],
  'officekit-screenshot-text.js': ['officekitScreenshotCopyText'],
};
export function screenshotEditorSource(html, workspace, modules) {
  const fail = why => { throw new Error(`build-app-ui: the 1.0.190 Screenshot Editor could not be used (${why}). Update screenshotEditorSource in scripts/build-app-ui.mjs to its new shape.`); };
  const start = html.indexOf('/* SCREENSHOT EDITOR CLIENT START */'), end = html.indexOf('let currentExtractedData = null;', start);
  if (start < 0 || end < 0) fail('its page code in legacy/index.html is missing');
  const page = html.slice(start, end);
  for (const name of ['officekitScreenshot =', 'function officekitLoadScreenshot', 'function clearScreenshotEditor', 'function bindScreenshotShortcut', 'function bindScreenshotEditor', 'function officekitValidateScreenshotOperations']) {
    if (!page.includes(name)) fail(`“${name}” is missing from its page code`);
  }
  const render = /let officekitScreenshotRenderSequence=0;\nasync function officekitRenderScreenshotExact\(\) \{[\s\S]*?\n\}\n/.exec(workspace);
  if (!render) fail('officekitRenderScreenshotExact is missing from assets/officekit-workspace.js');
  for (const file of SCREENSHOT_MODULES) {
    if (typeof modules[file] !== 'string') fail(`assets/${file} is missing`);
    try { new vm.Script(modules[file]); } catch (error) { fail(`assets/${file} does not parse: ${error.message}`); }
    for (const name of SCREENSHOT_EXPORTS[file]) if (!new RegExp(`\\b${name}\\b`).test(modules[file])) fail(`assets/${file} no longer exports ${name}`);
  }
  let ok = false;
  try {
    const s = vm.runInNewContext(`${page}\n({validate:officekitValidateScreenshotOperations,formats:OFFICEKIT_SAVE_FORMATS,state:officekitScreenshot})`,
      { TextEncoder, Error, Array, Number, JSON, Object, Math, String });
    const refused = (ops, w = 100, h = 100) => { try { s.validate(ops, w, h); return false; } catch (_) { return true; } };
    const rect = { type: 'rectangle', x: 0, y: 0, width: 10, height: 10, color: '#ff0000' };
    const frame = { type: 'frame', preset: 'ocean', padding: 'M', corners: 12, shadow: true };
    ok = JSON.stringify(s.validate([{ type: 'crop', x: 10, y: 10, width: 50, height: 40 }, { type: 'rotate', quarter_turns: 1 }], 100, 100)) === '{"width":40,"height":50}'
      && refused([rect, frame, rect]) && refused([{ ...rect, x: 95 }]) && refused([]) && refused([{ type: 'blur', x: 0, y: 0, width: 5, height: 5, radius: 0 }])
      && s.formats['png-optimized'] === 'PNG' && s.state.saveFormat === 'png' && s.state.tool === 'crop';
  } catch (_) { ok = false; }
  if (!ok) fail('it no longer answers as 1.0.190 did');
  return `const OfficeKitScreenshotCode=(shim)=>{
const {officekitApiUrl,officekitOutcome,officekitDownloadResultBlob,officekitDirectFetch,setConverterMode,switchTab,showAppFeedbackToast,tauriInvoke,officekitIsLicenseRequiredError,officekitReadLicenseState,root}=shim;
// The editor's section is in the document only while its page is open; its lookups by id and selector are answered
// from the section itself, so they work while it is away and never reach another page's elements.
const document=new Proxy(globalThis.document,{get(doc,key){
  if(key==='getElementById') return id=>(root.id===id?root:root.querySelector('#'+CSS.escape(id)));
  if(key==='querySelector'||key==='querySelectorAll') return selector=>root[key](selector);
  const value=Reflect.get(doc,key); return typeof value==='function'?value.bind(doc):value; }});
${page}
${render[0]}
// 1.0.190's page functions were window properties; the modules reach these through globalThis.
Object.assign(globalThis,{officekitScreenshotStatus,officekitScreenshotSetTool,officekitRenderScreenshotPreview,officekitScreenshotCoordinates});
${SCREENSHOT_MODULES.map(file => modules[file]).join('\n')}
// The shell's capture events and the shortcut choice are ui/wire/native.js's and Settings' now.
bindScreenshotShortcut=async()=>{};
bindScreenshotEditor();
return Object.freeze({state:officekitScreenshot,load:officekitLoadScreenshot,setTool:officekitScreenshotSetTool,clear:clearScreenshotEditor,status:officekitScreenshotStatus,
  busy:()=>officekitScreenshotLoads>0,readClipboard:()=>officekitReadScreenshotClipboardFile(),writeClipboard:blob=>officekitWriteScreenshotClipboardImage(blob)});
};`;
}
let systemToolsCache = null;
const readSystemTools = () => (systemToolsCache ??= readFileSync(new URL('../assets/officekit-system-tools.js', import.meta.url), 'utf8'));

// The shipped bundle can never show the prototype's sample data: the one switch into it (ui/data/source.js, which the
// parity tests turn on with ?fixture=prototype) is compiled to false. If the switch moves, the build stops by name.
export function shippedSourceSwitch(source) {
  const found = source.match(/const fixture = [^;\n]+;/g) || [];
  if (found.length !== 1) throw new Error('build-app-ui: the fixture switch could not be found in ui/data/source.js (expected one "const fixture = …;"). Update shippedSourceSwitch in scripts/build-app-ui.mjs to its new shape.');
  return source.replace(found[0], 'const fixture = false; // the shipped build has no fixture source');
}

// A wire file's work is its top-level `if(OfficeKitData.source==='real'…){ … }` statements; everything else at its top
// level is a declaration later files share. Each statement becomes a wiring step: it runs in a try of its own, so a
// step that throws is recorded (ui/data/wiring.js) and the steps after it still run. Only the statement is wrapped,
// which is already a block, so no declaration changes scope. A step whose end cannot be found, or a top-level `if` of
// another shape, stops the build by name.
export function wireSteps(file, source) {
  const lines = source.split('\n'), out = [];
  const fail = (line, why) => { throw new Error(`build-app-ui: ${why.replace('%', `ui/wire/${file} (line ${line + 1})`)}. Update the file or wireSteps in scripts/build-app-ui.mjs.`); };
  const whole = text => { try { new vm.Script(`'use strict';()=>{\n${text}\n}`); return true; } catch { return false; } };
  let steps = 0;
  for (let i = 0; i < lines.length; i++) {
    if (!/^if\b/.test(lines[i])) { out.push(lines[i]); continue; }
    if (!/^if\(OfficeKitData\.source==='real'.*\{$/.test(lines[i])) fail(i, '% has a top-level "if" that is not a wiring step');
    // The statement ends at a "}" in the first column; one inside a string of the step is told apart by reading the step.
    let end = i;
    do { end = lines.indexOf('}', end + 1); } while (end > 0 && !whole(lines.slice(i, end + 1).join('\n')));
    if (end < 0) fail(i, 'a wiring step in % has no end');
    out.push('try{', ...lines.slice(i, end + 1), `}catch(e){ OfficeKitWiring.fail(${JSON.stringify(`ui/wire/${file}`)},e); }`);
    steps++; i = end;
  }
  return { source: out.join('\n'), steps };
}

// What only the fixture build has: the sample sources that stand in for an engine. A sample file is one named
// *-sample.js, and the shipped build leaves it out, so nothing can run on a sample there, wired or not. If a name such
// a file declares is still in the shipped bundle, the build stops by name.
const SAMPLE_FILE = /-sample\.js$/;
export function shippedWithoutSamples(js, samples) {
  for (const [file, source] of Object.entries(samples)) {
    const left = [...source.matchAll(/^(?:const|let|function) ([A-Za-z_$][\w$]*)/gm)].map(m => m[1]).filter(name => new RegExp(`\\b${name.replace(/\$/g, '\\$')}\\b`).test(js));
    if (left.length) throw new Error(`build-app-ui: the shipped bundle still names ${left.join(', ')} from the sample file ui/look/${file}. Sample sources are for the fixture build only.`);
  }
  return js;
}

// fixture: the test-only build for the parity and motion specs (served under /fixture/ by ui-test-static-server).
// It keeps the fixture switch and adds the prototype's review harness (ui/fixture/harness.js). Never shipped.
export async function writeAppBundle({ root, outDir, fixture = false }) {
  const ui = path.join(root, 'ui');
  const read = (...parts) => readFile(path.join(ui, ...parts), 'utf8');
  const protoFiles = await readdir(path.join(ui, 'proto'));
  const parity = ext => protoFiles.filter(f => f.startsWith('parity-') && f.endsWith(ext)).sort();
  const order = [...APP_ORDER_HEAD, ...parity('.js'), ...APP_ORDER_TAIL].filter(f => fixture || !SAMPLE_FILE.test(f));
  const specFiles = (await readdir(path.join(ui, 'specs'))).filter(f => f.endsWith('.js')).sort();

  const tools = JSON.parse(await read('tools.json')).map(({ id, n, c, d, free }) => ({ id, n, c, d, free }));
  const search = JSON.parse(await read('search.json'));
  const specs = (await Promise.all(specFiles.map(f => read('specs', f)))).join('\n');
  // The new look (ui/look) draws over the prototype's own pages: its data goes in first, its page code before polish.js.
  const look = `const OfficeKitLook=(()=>{\n${(await Promise.all(['catalog.mjs', 'pics.mjs', 'scenes.mjs', 'pages.mjs'].map(f => read('look', f)))).join('\n').replace(/^import .*\n/gm, '').replace(/^export /gm, '')}\nreturn Object.freeze({LIST,FOLD,GROUP,CALLED,SAME,SAY,WHAT,TASKS,PAGES,PICS,SCENES,page,pic});\n})();`;
  const app = [look, ...await Promise.all(order.map(f => /^(look|charts|ease|settings|settings-sample|zones|choose|suggest|hide|hide-sample|plain|work|board|desk)\.js$/.test(f) ? read('look', f) : read('proto', f)))].join('\n');
  // The app's own wiring, run after the prototype's startup in the same scope, each step in a try of its own
  // (wireSteps). fence.js goes first and owned.js last: between them every wire file takes its part of the prototype.
  const wire = (await Promise.all(['fence.js', 'licence.js', 'intro.js', 'system.js', 'home.js', 'catalogue.js', 'intake.js', 'native.js', 'results.js', 'calculators.js', 'developer.js', 'editors.js', 'pdf.js', 'statement.js', 'pdf-editor.js', 'screenshot.js', 'images.js', 'media.js', 'privacy.js', 'system-tools.js', 'files.js', 'storage.js', 'ergonomics.js', 'audio.js', 'dictation.js', 'glass.js', 'settings.js', 'menubar.js', 'invoices.js', 'activity.js', 'history.js', 'help.js', 'setup.js', 'helper.js', 'owned.js'].map(async f => wireSteps(f, await read('wire', f)).source))).join('\n');
  const dataFiles = await Promise.all(['api.js', 'source.js', 'wiring.js', 'helper.js', 'licence.js', 'help.js', 'system.js', 'catalogue.js', 'records.js', 'speech.js', 'home.js', 'native.js', 'menubar.js', 'results.js', 'activity.js', 'history.js', 'calculators.js', 'developer.js', 'clipboard.js', 'pdf.js', 'statement.js', 'images.js', 'media.js', 'invoices.js', 'intro.js', 'keys.js', 'meeting-titles.js'].map(f => read('data', f)));
  if (!fixture) dataFiles[1] = shippedSourceSwitch(dataFiles[1]);
  const data = dataFiles.join('\n');
  const harness = fixture ? await read('fixture', 'harness.js') : '';
  const asset = f => readFile(path.join(root, 'assets', f), 'utf8');
  const legacyHtml = await readFile(path.join(root, 'legacy', 'index.html'), 'utf8');
  const settings = settingsCodeSource(await asset('officekit-setup.js'), await asset('officekit-global-desktop.js'), await asset('officekit-agents.js'));
  const audio = audioCodeSource(legacyHtml, await asset('officekit-audio-tools.js'), await asset('officekit-meeting-card.js'));
  // The 1.0.190 menu-bar code, unchanged, in a private scope: the Swift drawers get the model they were built for, and
  // the old tests keep covering it. Its page refresh gives way to the new window's feed (ui/wire/native.js).
  const menuFeed = `const OfficeKitMenuFeed=(()=>{
// The looks chosen in Settings › Menu bar go in as the drawers leave for the shell (ui/wire/menubar.js sets the hooks).
const hooks={refresh:()=>{},look:drawers=>drawers,stats:()=>{},read:()=>{}};
const tauriInvoke=()=>(cmd,args)=>window.__TAURI__.core.invoke(cmd,cmd==='menu_drawers_update'?{payload:JSON.stringify({drawers:hooks.look(JSON.parse(args.payload).drawers)})}:args);
const officekitApiUrl=p=>window.OfficeKitApi.url(p);
// 1.0.190's quit guard asks while a file operation runs (officekitDirectFilesState.busy): the File utilities' running job
// or an app removal (ui/wire/files.js OfficeKitFilesBusy).
const officekitDirectFilesState={get busy(){ return typeof globalThis.OfficeKitFilesBusy==='function'&&globalThis.OfficeKitFilesBusy()===true; }};
// …and while a Voice Transcription or Meeting Notes recording runs (1.0.190 meetingRecordingActive; ui/wire/audio.js sets it).
let meetingRecordingActive=false;
${await asset('officekit-workspace.js')}
officekitRefreshQuickStats=async()=>hooks.refresh();
const applyStats=officekitApplyMenuStats;
officekitApplyMenuStats=stats=>{ hooks.stats(stats); return applyStats(stats); };
return Object.freeze({hooks,load:officekitLoadMenuStats,apply:officekitApplyMenuStats,any:officekitMenuStatsAny,build:officekitBuildDrawers,
  record:officekitRecordStatSample,update:officekitUpdateDrawers,quit:officekitRunMenuDrawerQuit,cancelQuit:officekitCancelMenuDrawerQuit,
  networkCheck:officekitRunMenuNetworkHealthCheck,quitWarning:officekitQuitWarning,
  setLatest:data=>{ officekitLatestMetrics=data; },setCadence:seconds=>{ officekitDrawerCadenceSeconds=seconds; },setRecording:on=>{ meetingRecordingActive=on===true; }});
})();
${await asset('officekit-release-feed.js')}
// The 1.0.190 Color converter model (Phase D1), without its old page binding (it stops where no document exists).
(function(document){
${await asset('officekit-color.js')}
})(undefined);
// The 1.0.190 developer code (Phase D2), unchanged in a private scope: request builders, response checks, the JSON,
// URL and JWT helpers and the view helpers. Their page bindings find no document and stay inert.
const OfficeKitDevCode=(()=>{
const store=()=>{ try{ return globalThis.localStorage; }catch(_){ return null; } };
const window={fetch:(...a)=>globalThis.fetch(...a),officekitApiUrl:p=>globalThis.OfficeKitApi.url(p),atob:s=>globalThis.atob(s),crypto:globalThis.crypto,
  navigator:globalThis.navigator,URL:globalThis.URL,Blob:globalThis.Blob,setTimeout:(...a)=>globalThis.setTimeout(...a),clearTimeout:(...a)=>globalThis.clearTimeout(...a),
  get localStorage(){ return store(); },OfficeKitExtensions:{register(){}},document:{addEventListener(){},getElementById(){ return null; }}};
${await asset('officekit-slice-developer.js')}
${await asset('officekit-dev-views.js')}
return Object.freeze({slice:window.OfficeKitDeveloperSlice,core:window.OfficeKitDevLiveCore,views:window.OfficeKitDevViews});
})();
// The 1.0.190 editor code (Phase D2b), unchanged in a private scope: the Markdown view's requests, response check and
// textContent-only block tree; the data workbench's pure core (its page half finds no document and stops); the PDF slice's
// Documents to PDF request and response checks. Only element creation reaches the real document; nothing binds to it.
// The 1.0.190 PDF API client (Phase D3), unchanged in a private scope: multipart requests to /api/pdf/*, their bounds,
// messages and response checks. Its fetch is the window's (the authenticated one inside the app).
const OfficeKitPdfCode=(()=>{
const fetch=(...a)=>globalThis.fetch(...a);
const officekitApiUrl=p=>globalThis.OfficeKitApi.url(p);
${pdfClientSource(legacyHtml)}
${csvToTsvSource(await asset('officekit-results.js'))}
return Object.freeze({csvToTsv,runTask:officekitRunPdfTask,extractText:officekitExtractPdfText,tablePreview:officekitGetPdfTablePreview,exportTable:officekitExportPdfTable,
  // Asked twice: WebKit now and then sends a just-picked file as 0 bytes, so a PDF is unreadable only the second time.
  thumbnails:(...a)=>officekitGetPdfPageThumbnails(...a).catch(()=>officekitGetPdfPageThumbnails(...a)),passwordMessage:officekitPdfPasswordValidationMessage,parsePages:parsePdfPageSelection,compactPages:compactPdfPageNumbers});
})();
// The 1.0.190 Bank Statement Extractor client (Phase D3b), unchanged in a private scope: the statement form, column
// mapping JSON, the corrected-rows CSV, the input-error copy and the re-read mapping check. No network, no page.
const OfficeKitStatementCode=(()=>{
${statementClientSource(legacyHtml)}
return Object.freeze({formData:officekitStatementFormData,mappingJson:officekitStatementMappingJson,correctionCsv:officekitBuildStatementCorrectionCsv,
  inputError:officekitStatementInputErrorMessage,mappingMatches:officekitStatementMappingMatchesResponse});
})();
// The 1.0.190 PDF editor (Phase D3b): only its pure helpers are used; mount() is never called.
const OfficeKitPdfEditorCode=(()=>{
const window={};
${pdfEditorHelpersSource(await asset('officekit-pdf-editor.js'))}
const E=window.OfficeKitPdfEditor;
return Object.freeze({pointInPage:E.pointInPage,displayPoint:E.displayPoint,annotationChange:E.annotationChange,previewDescriptor:E.previewDescriptor,textEditDefaults:E.textEditDefaults,REPLACEMENT_FONTS:E.REPLACEMENT_FONTS});
})();
// The 1.0.190 image code (Phase D4), unchanged in a private scope: nothing binds to the page. The slice's hashchange
// listener and page half stay inert; Image to text's client reads through the window's (authenticated) fetch.
const OfficeKitImageCode=(()=>{
const window={OfficeKitExtensions:{register(){}},addEventListener(){},document:globalThis.document};
${imageCodeSource('officekit-image-batch.js', await asset('officekit-image-batch.js'))}
${imageCodeSource('officekit-slice-image.js', await asset('officekit-slice-image.js'))}
${imageCodeSource('officekit-qr.js', await asset('officekit-qr.js'))}
const textRoot={fetch:(...a)=>globalThis.fetch(...a),officekitApiUrl:p=>globalThis.OfficeKitApi.url(p)};
(function(globalThis){
${imageCodeSource('officekit-image-text.js', await asset('officekit-image-text.js'))}
})(textRoot);
return Object.freeze({batch:window.officekitImageBatch,tools:window.OfficeKitImageTools,qr:window.OfficeKitQr,text:textRoot.officekitImageText});
})();
// The 1.0.190 SVG rasteriser, unchanged in a private scope: it reads the chosen file, keeps drawing elements only, and
// draws through an image on a canvas. The SVG is never put into the page as markup.
${svgCodeSource(legacyHtml)}
${mediaCodeSource(await asset('officekit-media.js'))}
${mediaPreviewCodeSource(await asset('officekit-media-preview.js'))}
// The 1.0.190 Privacy code (Phase D5), unchanged in a private scope: the password client reads through the window's
// (authenticated) fetch; the PII report check and output name are pure.
// The 1.0.190 System pages (Phase D5), unchanged in a private scope: Startup items' and Security check's validation and
// summaries, their request helpers (the window's authenticated fetch, the shell's invoke) and the System overview model.
const OfficeKitSysCode=(()=>{
const tauriInvoke=()=>window.__TAURI__.core.invoke;
const officekitApiUrl=p=>globalThis.OfficeKitApi.url(p);
${systemCodeSource('officekit-system-tools.js', await asset('officekit-system-tools.js'))}
${systemCodeSource('officekit-startup.js', await asset('officekit-startup.js'))}
${systemCodeSource('officekit-security.js', await asset('officekit-security.js'))}
const overview={};
(function(window,document,module){
${systemCodeSource('officekit-system-overview.js', await asset('officekit-system-overview.js'))}
})(overview,undefined,undefined);
return Object.freeze({request:officekitSysRequest,native:officekitSysNative,hasNative:officekitSysHasNative,message:officekitSysMessage,ago:officekitSysAgo,hue:officekitSysHue,count:officekitSysCount,
  startup:{validateList:officekitStartupValidateList,validateItem:officekitStartupValidateItem,summary:officekitStartupSummary,sections:officekitStartupSections,description:officekitStartupDescription},
  security:{validate:officekitSecurityValidate,summary:officekitSecuritySummary,items:officekitSecurityItems,panes:officekitSecurityPanes,states:officekitSecurityStates,needsAttention:officekitSecurityNeedsAttention,recovery:officekitSecurityRecoveryNote,description:officekitSecurityDescription},
  overview:overview.OfficeKitSystemOverview});
})();
const OfficeKitPrivacyCode=(()=>{
${privacyCodeSource(legacyHtml)}
const passwords=createOfficekitPasswordClient({fetchImpl:(...a)=>globalThis.fetch(...a),readResponse:officekitReadApiResponse,apiUrl:p=>globalThis.OfficeKitApi.url(p)});
return Object.freeze({passwords,bits:officekitPasswordBits,readResponse:officekitReadApiResponse,validateScan:officekitPiiValidateScan,fileType:officekitPiiFileType,outputName:officekitPiiOutputFilename,copyImage:blob=>officekitWriteScreenshotClipboardImage(blob)});
})();
// The 1.0.190 Files tools code (Phase D5), unchanged in a private scope: bounds, formats, the checksum check, the
// Find files lists, the compare CSV, ZIP names, rename options and part sizes, and the state objects they read.
const OfficeKitFileCode=(()=>{
${csvFormulaGuardSource(await asset('officekit-results.js'))}
const global={officekitCsvFormulaGuard:csvFormulaGuard};
${fileToolsCodeSource(await asset('officekit-file-tools.js'))}
return Object.freeze({${FILE_TOOL_NAMES}});
})();
// The 1.0.190 Storage analyser and Space map (Phase D5b), unchanged in a private scope, flows included. Only its page
// drawing is re-pointed: render, the status line and the early-pass tick go to the new window's hooks, and its
// OfficeKitActivity calls to the hook that records runs. Requests use the window's (authenticated) fetch; native
// commands the shell's invoke.
const OfficeKitStorageCode=(()=>{
const hooks={render(){},status(){},tick(){},progress(){},activity:null};
const tauriInvoke=()=>globalThis.__TAURI__.core.invoke;
const officekitApiUrl=p=>globalThis.OfficeKitApi.url(p);
const fetch=(...a)=>globalThis.fetch(...a);
const window={get __TAURI__(){ return globalThis.__TAURI__; },get OfficeKitActivity(){ return hooks.activity; }};
${storageCodeSource('officekit-storage.js', await asset('officekit-storage.js'))}
${storageCodeSource('officekit-storage-map.js', await asset('officekit-storage-map.js'))}
officekitStorageRender=()=>hooks.render();
officekitStorageSetStatus=(text,error=false)=>hooks.status(text,error);
officekitStorageEarlyTick=()=>hooks.tick();
officekitStorageFooter=()=>hooks.render();
officekitStorageProgress=()=>hooks.progress();
return Object.freeze({hooks,state:officekitStorage,copy:officekitStorageGroupCopy,legend:officekitStorageLegend,deviceGroups:officekitStorageDeviceGroups,simulatorGroups:officekitStorageSimulatorGroups,
  bytes:officekitStorageBytes,count:officekitStorageCount,sum:officekitStorageSum,ago:officekitStorageAgo,age:officekitStorageAge,elapsed:officekitStorageElapsed,list:officekitStorageList,
  validateScan:officekitStorageValidateScan,request:officekitStorageRequest,hasNative:officekitStorageHasNative,native:()=>officekitStorageNative(),
  loadLatest:officekitStorageLoadLatest,load:officekitStorageLoad,showResult:officekitStorageShowResult,focus:officekitStorageFocus,check:officekitStorageCheck,poll:officekitStoragePoll,stop:officekitStorageStop,
  groups:officekitStorageGroups,totals:officekitStorageTotals,sectionHint:officekitStorageSectionHint,systemSummary:officekitStorageSystemSummary,systemLabel:officekitStorageSystemLabel,
  warnings:officekitStorageWarnings,selected:officekitStorageSelectedItems,actionLabel:officekitStorageActionLabel,canClean:officekitStorageCanClean,setSelection:officekitStorageSetSelection,
  checkState:officekitStorageCheckState,keepers:officekitStorageKeepers,sets:officekitStorageSets,dropKept:officekitStorageDropKept,created:officekitStorageCreated,folderOf:officekitStorageFolderOf,
  unitDetail:officekitStorageUnitDetail,groupHint:officekitStorageGroupHint,toolName:officekitStorageToolName,isSimulator:officekitStorageIsSimulator,isPermanent:officekitStorageIsPermanent,
  names:officekitStorageNames,volumeName:officekitStorageVolumeName,foundSafe:officekitStorageFoundSafe,earlyText:officekitStorageEarlyText,
  confirmCopy:officekitStorageConfirmCopy,move:officekitStorageMove,stopMove:officekitStorageStopMove,workGroups:officekitStorageWorkGroups,doneTitle:officekitStorageDoneTitle,doneRowText:officekitStorageDoneRowText,emptyTrash:officekitStorageEmptyTrash,
  reveal:officekitStorageReveal,revealFolder:officekitStorageRevealFolder,thumbnail:officekitStorageThumbnail,
  mapTrail:officekitStorageMapTrail,mapName:officekitStorageMapName,mapLabel:officekitStorageMapLabel});
})();
// The 1.0.190 Applications page (Phase D5b), unchanged in a private scope on its own copy of the system-tools helpers.
// Its render and status line go to the new window's hooks; officekitDirectFilesState is the removal flag 1.0.190's quit
// guard reads (ui/wire/files.js folds it into OfficeKitFilesBusy).
const OfficeKitAppsCode=(()=>{
const hooks={render(){},status(){},progress(){}};
const tauriInvoke=()=>globalThis.__TAURI__.core.invoke;
const officekitApiUrl=p=>globalThis.OfficeKitApi.url(p);
const fetch=(...a)=>globalThis.fetch(...a);
const officekitDirectFilesState={busy:false};
${await asset('officekit-system-tools.js')}
${storageCodeSource('officekit-applications.js', await asset('officekit-applications.js'))}
officekitAppsRender=()=>hooks.render();
officekitAppsProgress=()=>hooks.progress();
officekitSysStatus=(node,text,error=false)=>hooks.status(text,error);
return Object.freeze({hooks,state:officekitApps,filesState:officekitDirectFilesState,check:officekitAppsCheck,move:officekitAppsMove,stopMove:officekitAppsStopMove,doneTitle:officekitAppsDoneTitle,nextStep:officekitAppsNextStep,reveal:officekitAppsReveal,uninstaller:officekitAppsUninstaller,
  selectable:officekitAppsSelectable,sorted:officekitAppsSorted,selection:officekitAppsSelection,primaryLabel:officekitAppsPrimaryLabel,statusText:officekitAppsStatusText,confirmCopy:officekitAppsConfirmCopy,
  toggle:officekitAppsToggle,orphanName:officekitAppsOrphanName,kinds:officekitAppsKinds,home:officekitAppsHome,initials:officekitAppsInitials,sub:officekitAppsSub,
  bytes:officekitSysBytes,count:officekitSysCount,ago:officekitSysAgo,hue:officekitSysHue,hasNative:officekitSysHasNative,
  planApps:officekitAppsPlanApps,planOrphans:officekitAppsPlanOrphans,staleSeconds:officekitAppsStaleSeconds,sorts:officekitAppsSorts,description:officekitAppsDescription});
})();
// The 1.0.190 Files shell's Restore from Trash (Phase D5b), unchanged in a private scope: the paged list, the native
// confirm/apply, Restore to…, Forget, reveal and the disclosure copy. Its render and in-place sync go to the hooks.
const OfficeKitTrashCode=(()=>{
const hooks={render(){}};
const tauriInvoke=()=>globalThis.__TAURI__.core.invoke;
const officekitApiUrl=p=>globalThis.OfficeKitApi.url(p);
const fetch=(...a)=>globalThis.fetch(...a);
${storageCodeSource('officekit-files.js', await asset('officekit-files.js'))}
officekitTrashRender=()=>hooks.render();
officekitTrashSync=()=>hooks.render();
return Object.freeze({hooks,state:officekitTrashState,copy:officekitTrashCopy,states:officekitTrashStates,load:officekitTrashLoad,restoreSelected:officekitTrashRestoreSelected,
  restoreTo:officekitTrashRestoreTo,forget:officekitTrashForget,reveal:officekitTrashReveal,done:officekitTrashDone,bytes:officekitInspectBytes,when:officekitTrashWhen,count:officekitTrashCount});
})();
// The 1.0.190 Settings › Ergonomics model (Phase D6), unchanged in a private scope: its page half finds no root and
// stays inert. The Ergonomics page (ui/wire/ergonomics.js) calls the same native commands with it.
const OfficeKitErgoCode=(()=>{
const window={};
(function(window,document){
${ergonomicsCodeSource(await asset('officekit-ergonomics.js'))}
})(window,{readyState:'complete',getElementById(){ return null; },addEventListener(){}});
return Object.freeze(window.OfficeKitErgonomicsCore);
})();
// The 1.0.190 audio code (Phase D6), unchanged in a private scope: the transcript History store and the "How it was
// made" helpers cut from legacy/index.html, the audio tools' model and the saved-meeting card's driver (their page halves
// find no document). The pages (ui/wire/audio.js) drive the same native commands and events with them.
const OfficeKitAudioCode=(()=>{
${audio.cuts}
const audio={get localStorage(){ return window.localStorage; }}, card={}; // a meeting's own-notes drafts
(function(window,globalThis){
${audio.audioTools}
})(audio,audio);
(function(window,globalThis){
${audio.meetingCard}
})(card,card);
return Object.freeze({history:storage=>createOfficeKitDictationHistory(storage),when:dictationHistoryWhen,wordDiff:dictationWordDiff,DELIVERY:DICTATION_DELIVERY_LABELS,FAILURE:DICTATION_FAILURE_LABELS,
  wordCount:dictationWordCount,lostWords:dictationLostWords,levels:dictationLevels,lossLevel:dictationLossLevel,failureSummary:dictationFailureSummary,hotkeyLabel:dictationHotkeyLabel,
  audio:audio.OfficeKitAudio,card:card.OfficeKitMeetingCard});
})();
// The 1.0.190 push-to-talk code (Phase F), unchanged in a private scope. ui/wire/dictation.js drives the native
// dictation with it at start, as 1.0.190's main window did; Settings › Dictation edits the same stores.
const OfficeKitDictationCode=(()=>{
const window={get localStorage(){ try{ return globalThis.localStorage; }catch(_){ return null; } }};
let dictationSmartPreferencesStore=null;
${dictationCodeSource(legacyHtml)}
return Object.freeze(${DICTATION_API});
})();
// The 1.0.190 tour's auto-start rule (Phase G), in a private scope; ui/wire/setup.js asks it at launch.
const OfficeKitTourCode=(()=>{
const store=()=>{ try{ return globalThis.localStorage; }catch(_){ return null; } };
const ls={getItem:k=>{ try{ return store().getItem(k); }catch(_){ return null; } },setItem(){},removeItem(){}};
const doc={readyState:'loading',getElementById:id=>id==='app-build-version'?{textContent:'Version '+((globalThis.document.querySelector('meta[name="officekit-version"]')||{}).content||'')}:null,querySelector(){ return null; }};
const win={get location(){ return globalThis.location; },addEventListener(){}};
(function(window,document,navigator,localStorage){
${tourCodeSource(await asset('officekit-tour.js'))}
})(win,doc,globalThis.navigator,ls);
return Object.freeze({shouldAutoStart:()=>win.OfficeKitTour.shouldAutoStart(),KEYS:${jsJson(TOUR_KEYS)}});
})();
// The 1.0.190 Settings models (Phase F), unchanged in a private scope: first-run setup's permissions, tools and speech
// model, and the global desktop helpers. Their page halves find no document. ui/wire/settings.js uses them.
// The settings list (assets/officekit-settings-index.js) for ⌘K and the launcher's open-at-a-row (ui/wire/settings.js).
const OfficeKitSettingsIndex=Object.freeze(${settingsIndexSource(await asset('officekit-settings-index.js'))});
const OfficeKitSettingsCode=(()=>{
const store=()=>{ try{ return globalThis.localStorage; }catch(_){ return null; } };
const doc={readyState:'complete',getElementById(){ return null; },querySelector(){ return null; },querySelectorAll(){ return []; },addEventListener(){},removeEventListener(){},dispatchEvent(){}};
const pref=OfficeKitDictationCode.hotkeyPref;
const macDictationKeyCodes=OfficeKitDictationCode.KEYCODES;
const desk={get __TAURI__(){ return globalThis.__TAURI__; },get localStorage(){ return store(); }};
(function(window,document){
${settings.desktop}
})(desk,doc);
// Setup's start-up (banners, the first-run decision) waits for a DOMContentLoaded that never comes: the new window owns those.
const g={document:{...doc,readyState:'loading'},addEventListener(){},location:{search:''},navigator:{webdriver:true},officekitGlobalDesktop:desk.officekitGlobalDesktop,
  get __TAURI__(){ return globalThis.__TAURI__; },get localStorage(){ return store(); },
  dictationHotkeyLabel:(k,b)=>OfficeKitAudioCode.hotkeyLabel(k,b),
  persistDictationHotkeyEnabled:on=>{ try{ pref(store()).setEnabled(on); }catch(_){ /* only the restore wish */ } },
  // The wish is saved before this is called; saving it again here would undo an Off chosen meanwhile.
  enablePreparedDictationHotkey:()=>globalThis.__TAURI__.core.invoke('dictation_hotkey_enable')};
(function(window){
${settings.setup}
})(g);
const ag={};
(function(window){
${settings.agents}
})(ag);
return Object.freeze({setup:g.officekitSetup,desktop:desk.officekitGlobalDesktop,agents:ag.OfficeKitAgents});
})();
// The 1.0.190 invoice workbench (Phase D6b), unchanged in a private scope: create(deps) is its whole page, view and
// flows, mounted by ui/wire/invoices.js. Its launcher destinations are kept for the entry presets.
const OfficeKitInvoiceCode=(()=>{
const window={addEventListener(){},OfficeKitExtensions:{register(d){ window.registered=d; }}};
(function(window){
${invoiceCodeSource(await asset('officekit-slice-invoices.js'))}
})(window);
return Object.freeze({create:window.OfficeKitInvoices.create,formatMoney:window.OfficeKitInvoices.formatMoney,helpers:window.OfficeKitInvoices.helpers,destinations:window.registered.destinations});
})();
const OfficeKitEditorCode=(()=>{
const store=()=>{ try{ return globalThis.localStorage; }catch(_){ return null; } };
const document={createElement:t=>globalThis.document.createElement(t),createTextNode:t=>globalThis.document.createTextNode(t),getElementById(){ return null; },addEventListener(){}};
const window={fetch:(...a)=>globalThis.fetch(...a),officekitApiUrl:p=>globalThis.OfficeKitApi.url(p),URL:globalThis.URL,Blob:globalThis.Blob,FormData:globalThis.FormData,
  setTimeout:(...a)=>globalThis.setTimeout(...a),clearTimeout:(...a)=>globalThis.clearTimeout(...a),get localStorage(){ return store(); },
  OfficeKitDeveloperSlice:OfficeKitDevCode.slice,OfficeKitExtensions:{register(){}},document};
(function(window,document){
${await asset('officekit-slice-pdf-tools.js')}
})(window,document);
(function(window){
${await asset('officekit-markdown-view.js')}
})(window);
const workbench={officekitCsvFormulaGuard:null,get localStorage(){ return store(); }};
(function(window){
${csvFormulaGuardSource(await asset('officekit-results.js'))}
window.officekitCsvFormulaGuard=csvFormulaGuard;
${await asset('officekit-data-workbench.js')}
})(workbench);
return Object.freeze({markdown:window.OfficeKitMarkdownView,pdf:window.OfficeKitPdfSlice,data:workbench.OfficeKitDataWorkbenchCore});
})();`;
  const screenshot = screenshotEditorSource(legacyHtml, await asset('officekit-workspace.js'),
    Object.fromEntries(await Promise.all(SCREENSHOT_MODULES.map(async f => [f, await asset(f)]))));
  // The start-up says it finished as its last statement. The listener after it runs whether or not the start-up threw:
  // a failed or unfinished start closes the window (ui/data/wiring.js).
  const js = `'use strict';
${data}
${menuFeed}
${screenshot}
const TOOLS=${jsJson(tools)};
const TOOLS_SAID=${jsJson(toolsSaid(tools.length))};
const SEARCH=${jsJson(search)};
const SPECS={};
function SPEC(s){ SPECS[s.id]=s; }
${specs}
document.addEventListener('DOMContentLoaded',()=>{
${harness}
${app}
${wire}
OfficeKitWiring.finished();
});
document.addEventListener('DOMContentLoaded',()=>{ OfficeKitWiring.check(document); });
`;
  if (!fixture) shippedWithoutSamples(js, Object.fromEntries(await Promise.all(APP_ORDER_TAIL.filter(f => SAMPLE_FILE.test(f)).map(async f => [f, await read('look', f)]))));
  const cssFiles = ['base.css', ...parity('.css'), 'polish.css', 'refine.css'];
  // Invoices (Phase D6b) keep 1.0.190's stylesheet, mapped onto the prototype's tokens by ui/invoices.css.
  const css = `${(await Promise.all(cssFiles.map(f => read('proto', f)))).join('\n')}\n${await read('app-window.css')}\n${invoiceCssSource(await asset('officekit-slice-invoices.css'))}\n${await read('invoices.css')}\n${await read('screenshot-editor.css')}\n${await read('look', 'look.css')}\n${await read('look', 'settings.css')}`;

  const { LIST } = await import(pathToFileURL(path.join(root, 'ui', 'look', 'catalog.mjs')));
  const names = `const NAMES = ${JSON.stringify(Object.assign({}, ...Object.values(LIST).flatMap(kinds => Object.values(kinds))))};\nfor (const id in PICS) if (!NAMES[id]) delete PICS[id];\nconst TOOLS_SAID = ${jsJson(toolsSaid(tools.length))};\n`; // the intro shows pages, not the jobs folded into them
  await mkdir(outDir, { recursive: true });
  await Promise.all([
    // People read sizes as MB: the 1.0.190 code cut in above still writes “64 MiB” in its messages. Only text matches.
    writeFile(path.join(outDir, 'officekit-app.js'), js.replace(/([\d}]) MiB\b/g, '$1 MB')),
    writeFile(path.join(outDir, 'officekit-app.css'), css),
    // The first-open intro: its own page in the window's #intro frame, with external script and styles. The tools'
    // drawings and names (ui/look), its page and its sound go ahead of the script.
    writeFile(path.join(outDir, 'officekit-intro.html'), await read('intro', 'intro.html')),
    writeFile(path.join(outDir, 'officekit-intro.js'), `${(await read('look', 'pics.mjs')).replace(/^export /gm, '')}\n${names}${await read('intro', 'welcome.js')}${await read('intro', 'sound.js')}${await read('intro', 'intro.js')}`),
    writeFile(path.join(outDir, 'officekit-intro.css'), await read('intro', 'intro.css')),
    // The side windows' stylesheet (Phase H).
    writeFile(path.join(outDir, 'officekit-side.css'), sideWindowCssSource(await read('proto', 'base.css'), await read('side-windows.css'))),
  ]);
  return { jsBytes: js.length, cssBytes: css.length };
}
