import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';
import vm from 'node:vm';

const html = fs.readFileSync('index.html', 'utf8');
const client = fs.readFileSync('assets/officekit-media.js', 'utf8');
const script = client;
const builder = fs.readFileSync('scripts/build-ui-assets.mjs', 'utf8');
const tauriWindowManager = fs.readFileSync('src-tauri/vendor/tauri/src/manager/window.rs', 'utf8');
const tauriWebviewManager = fs.readFileSync('src-tauri/vendor/tauri/src/manager/webview.rs', 'utf8');

test('Media Toolkit returns to the converter through a semantic link', () => {
  const start = html.indexOf('<section id="media-toolkit-panel"');
  const end = html.indexOf('<div id="generic-converter-panel"', start);
  const panelMarkup = html.slice(start, end);
  const header = panelMarkup.match(/<header[^>]*>[\s\S]*?<\/header>/)?.[0] ?? '';
  assert.match(header, /<a href="#generic-converter-panel" class="link link-hover text-sm font-semibold" data-officekit-click="setConverterMode\('convert'\)">← Other converter tools<\/a>/);
  assert.doesNotMatch(header, /<button[^>]*>← Other converter tools<\/button>/);
});

test('Media Toolkit picks the operation type from the files and hides JPEG as a target for JPEG-only batches', () => {
  assert.match(client, /function batchKinds\(\) \{/, 'the batch kinds come from the files');
  assert.match(client, /if \(only\.length === 1 && \$\('kind'\)\.value !== only\[0\]\) \$\('kind'\)\.value = only\[0\];/, 'one detected kind selects that kind');
  assert.match(client, /parent\.label = `\$\{kindLabels\[groupKind\]\} \(\$\{count\} \$\{count === 1 \? 'file' : 'files'\}\)`;/, 'a mixed batch lists one labelled group per kind');
  assert.match(client, /kind = operationKind\(select\.value\); \$\('kind'\)\.value = kind;/, 'the chosen operation sets the type in a mixed batch');
  assert.match(client, /const allJpeg = inputExtensions\.size > 0 && \[\.\.\.inputExtensions\]\.every/, 'JPEG-only batches are detected');
  assert.match(client, /!\(allJpeg && format === 'jpeg'\)/, 'JPEG is removed from the convert targets for those batches');
  // Drop first, then pick a task (approved 2026-12-09): the type and operation lists are hidden state; tabs and tiles are the controls.
  assert.match(html, /<select id="media-toolkit-kind" class="hidden" aria-hidden="true" tabindex="-1">/, 'the media type list is hidden state, not a picker');
  assert.match(html, /<select id="media-toolkit-operation" class="hidden" aria-hidden="true" tabindex="-1">/, 'the operation list is hidden state, not a dropdown');
  assert.match(html, /id="media-toolkit-kind-tabs"[^>]*role="tablist"/, 'one tab per media type in a mixed batch');
  assert.match(html, /id="media-toolkit-tiles"[^>]*role="group"/, 'the tasks are visible tiles');
  assert.doesNotMatch(html, /What do you want to do\?/, 'the task dropdown label is gone');
});

test('Choose files lives in the drop zone, never in the bottom bar', () => {
  const dropzone = html.match(/<div id="media-toolkit-dropzone"[\s\S]*?<\/div>/)?.[0] ?? '';
  assert.match(dropzone, /<button id="media-toolkit-select" type="button" class="btn btn-outline btn-sm">Choose files…<\/button>/);
  const dock = html.match(/<footer id="media-toolkit-action-dock"[\s\S]*?<\/footer>/)?.[0] ?? '';
  assert.doesNotMatch(dock, /media-toolkit-select|Select files|Choose files/, 'the bar holds the action, not file choosing');
  assert.match(dock, /id="media-toolkit-run"[^>]*>Prepare<\/button>/, 'with nothing chosen the main button just says Prepare');
  assert.doesNotMatch(html, /Select files<\/a>/);
});

test('Media Toolkit has one Operation-free layout: no step chips, no Next card, no numbered or repeated headings', () => {
  const start = html.indexOf('<section id="media-toolkit-panel"');
  const end = html.indexOf('<section id="media-toolkit-automations-view"', start);
  const panel = html.slice(start, end);
  assert.doesNotMatch(panel, /media-toolkit-steps|media-toolkit-next|ok-steps/);
  assert.doesNotMatch(panel, /2 · Operation|1 · Files/);
  assert.equal((panel.match(/<h2\b/g) || []).length, 0, 'no card headings repeat what the screen already shows');
  assert.match(panel, /id="media-toolkit-strip"/);
  assert.match(panel, /id="media-toolkit-file-panel"/);
  assert.match(panel, /Add or remove/);
  assert.match(panel, /Add files…/);
});

test('opening Media Toolkit scrolls only the tool body, never the app shell', () => {
  assert.doesNotMatch(html, /getElementById\('media-toolkit-panel'\)\.scrollIntoView/, 'scrollIntoView also scrolls the app shell');
  assert.match(html, /const toolBody = document\.getElementById\('app-main'\);\s+toolBody\?\.scrollTo\(\{ top: 0/);
});

test('every catalogue operation has a task tile and the tile copy names no removed controls', () => {
  const catalogue = fs.readFileSync('officekit/engines/engine_media_capabilities.py', 'utf8');
  const ids = [...catalogue.matchAll(/^\s+\("((?:image|video|pdf|audio)-[a-z-]+)", "/gm)].map(match => match[1]);
  assert.ok(ids.length >= 28, `found ${ids.length} operations in the catalogue`);
  const tiles = client.slice(client.indexOf('const taskTiles = {'), client.indexOf('const variantLabels'));
  for (const id of ids) assert.ok(tiles.includes(`'${id}'`), `operation ${id} is reachable from a task tile`);
  assert.doesNotMatch(tiles, /Aspect ratio/, 'crop takes a pixel rectangle, not an aspect ratio');
});

function loadTaskCopy({ files = [], kind = 'image', operationId = 'image-optimize', activePipeline = null } = {}) {
  const start = client.indexOf('const taskTiles = {');
  const end = client.indexOf('const kindForFile');
  const runStart = client.indexOf('function runLabel(total) {');
  const runEnd = client.indexOf('async function saveReady()');
  const source = `${client.slice(start, end)}\n${client.slice(runStart, runEnd)}\nreturn { runLabel, formatLabel, nounFor, tileForOperation };`;
  const context = {
    state: { activePipeline }, batchKinds: () => [...new Set(files)], activeOperation: () => ({ id: operationId }),
    $: () => ({ value: kind }),
  };
  return vm.runInNewContext(`(() => { ${source} })()`, context);
}

test('the main button names the task and the count, and never claims a file when none is chosen', () => {
  assert.equal(loadTaskCopy().runLabel(0), 'Prepare');
  assert.equal(loadTaskCopy({ files: ['image'], operationId: 'image-optimize' }).runLabel(1), 'Compress 1 image');
  assert.equal(loadTaskCopy({ files: ['image'], operationId: 'image-optimize' }).runLabel(3), 'Compress 3 images');
  assert.equal(loadTaskCopy({ files: ['video'], kind: 'video', operationId: 'video-optimize' }).runLabel(1), 'Compress 1 video');
  assert.equal(loadTaskCopy({ files: ['pdf'], kind: 'pdf', operationId: 'pdf-fit-size' }).runLabel(2), 'Fit 2 PDFs');
  assert.equal(loadTaskCopy({ files: ['audio'], kind: 'audio', operationId: 'audio-normalize' }).runLabel(1), 'Normalize 1 audio file');
  assert.equal(loadTaskCopy({ files: ['image'], operationId: 'image-watermark-overlay' }).runLabel(2), 'Watermark 2 images', 'a text or logo watermark share one verb');
  assert.equal(loadTaskCopy({ files: ['image', 'video'], operationId: 'image-optimize' }).runLabel(3), 'Prepare 3 files', 'a mixed batch says Prepare');
  assert.equal(loadTaskCopy({ files: ['video'], kind: 'video', operationId: 'video-speed' }).runLabel(1), 'Prepare 1 file', 'a task without a natural verb says Prepare');
  assert.equal(loadTaskCopy({ files: ['image'], operationId: 'image-optimize', activePipeline: { id: 'p' } }).runLabel(2), 'Prepare 2 files', 'a saved pipeline says Prepare');
  // A link alone has no file, so the type comes from the link's content type.
  assert.equal(loadTaskCopy({ files: [], kind: 'video', operationId: 'video-optimize' }).runLabel(1), 'Compress 1 video');
  assert.doesNotMatch(loadTaskCopy({ files: ['video'], kind: 'video', operationId: 'video-optimize' }).runLabel(1), /\/|·/, 'operation names with a slash or dot never reach the button');
});

test('result formats read as names, and M4V is called MP4 only when no real MP4 is offered', () => {
  const { formatLabel } = loadTaskCopy();
  assert.equal(formatLabel('m4v', ['m4v', 'mov']), 'MP4 (.m4v)');
  assert.equal(formatLabel('m4v', ['m4v', 'mov', 'mp4']), 'M4V', 'two different "MP4" entries would be confusing');
  assert.equal(formatLabel('mp4', ['m4v', 'mp4']), 'MP4');
  assert.equal(formatLabel('jpeg', ['jpeg']), 'JPEG');
  assert.equal(formatLabel('x265', ['x265']), 'HEVC (x265)');
  assert.equal(formatLabel('unknownformat', []), 'UNKNOWNFORMAT');
});

test('Result format is an ordinary field in the settings grid, labelled like its neighbours', () => {
  assert.match(html, /<label id="media-toolkit-format-bar" class="form-control hidden w-full gap-1"><span class="label-text text-xs font-semibold">Result format<\/span><select id="media-toolkit-result-format"/);
  assert.match(html, /<div id="media-toolkit-settings-fields" class="contents"><\/div>/, 'its fields share one grid with the format');
  assert.doesNotMatch(client, /bar\.classList\.add\('flex'\)/);
});

test('Smaller, Balanced and Higher is a segmented choice backed by one hidden value', () => {
  const settings = client.slice(client.indexOf('function renderSettings()'), client.indexOf('function syncSettingsFromForm()'));
  assert.match(settings, /const segmented = key === 'quality' && typeof raw === 'string'/);
  assert.match(settings, /input\.type = 'hidden'/);
  assert.match(settings, /input\.dispatchEvent\(new Event\('change', \{ bubbles: true \}\)\)/);
  assert.match(settings, /const label = document\.createElement\(segmented \? 'div' : 'label'\)/, 'a label would click its first option');
});

test('the drop zone and the YouTube / X link message state what OfficeKit can and cannot do', () => {
  assert.match(html, /Drop images, videos, PDFs or audio/);
  assert.match(html, /Up to 30 files\. Types can be mixed\. Originals are never changed\./);
  assert.match(html, /Pages such as YouTube or X are not media files/);
  assert.match(html, /<button id="media-toolkit-preview-url" type="button" class="btn btn-outline join-item">Check link<\/button>/);
  const engine = fs.readFileSync('officekit/engines/engine_media_import.py', 'utf8');
  assert.match(engine, /STREAMING_PAGE_SITES = \{"youtube\.com": "YouTube", "youtu\.be": "YouTube", "x\.com": "X", "twitter\.com": "X"\}/);
  assert.match(engine, /This is a \{site\} page, not a video file\. OfficeKit can't download from YouTube or X\./);
});

test('Media Toolkit UI contains all desktop transform operation IDs', () => {
  for (const id of [
    'image-optimize','image-fit-size','image-convert','image-resize','image-crop','image-strip-metadata','image-watermark',
    'video-optimize','video-hevc-convert','video-fit-size','video-crop','video-resize','video-speed','video-mute','video-to-gif',
    'pdf-lossless-compress','pdf-visual-optimize','pdf-fit-size','pdf-crop',
    'audio-optimize','audio-convert','audio-fit-size','audio-normalize','audio-artwork',
  ]) assert.match(client, new RegExp(`['"]${id}['"]`), `operation ${id} is represented`);
});

test('Media Toolkit discovers build capability and never offers unavailable actions to run', () => {
  assert.match(client, /\/api\/media-capabilities/);
  assert.match(client, /operationById\(operationId\)\?\.formats/);
  assert.match(client, /'avif'/);
  assert.match(client, /'jxl'/);
  assert.match(client, /option\.disabled = !operation\.available/);
  assert.match(client, /\/api\/media-jobs/);
  assert.match(client, /\/api\/media-artifacts/);
  assert.match(client, /file_selection_open/);
  assert.match(client, /than original/);
  assert.match(client, /target not met/);
  assert.match(client, /HEVC video · MOV/);
  assert.match(client, /api\/media-pipelines/);
  assert.match(client, /api\/media-pipeline-triggers/);
  assert.match(client, /pinnedPipelineForTrigger/);
  assert.match(html, /Save paused pipeline/);
});

test('Media Toolkit never sends a failed artifact response to the native save bridge', () => {
  const helperStart = client.indexOf('async function fetchArtifactBlob(');
  const helperEnd = client.indexOf('\n  function activeOperation()', helperStart);
  const helper = client.slice(helperStart, helperEnd);
  assert.match(helper, /if \(!response\.ok\) \{[\s\S]*throw error;[\s\S]*\}\s+return response\.blob\(\);/);
  assert.match(client, /fetchArtifactBlob\(item\.artifactId, 'The result could not be saved\.'\)/);
  assert.match(client, /fetchArtifactBlob\(item\.artifactId, 'The prepared copy could not be saved\.'\)/);
  assert.doesNotMatch(client, /apiFetch\(`\/api\/media-artifacts\/\$\{item\.artifactId\}`\)\)\.blob\(\)/);
});

test('image preparation summaries use the shared readable size formatter', () => {
  assert.match(client, /Prepared \$\{outcome\.outputName \|\| 'clipboard image'\} · \$\{window\.OfficeKitFormatters\.fileSize\(outcome\.outputBytes\)\}/);
  assert.match(client, /Prepared \$\{result\.outputName \|\| 'clipboard image'\} · \$\{window\.OfficeKitFormatters\.fileSize\(result\.outputBytes\)\}/);
});

test('Media Toolkit rejects an expired artifact response before reading it as a result file', async () => {
  const helperStart = client.indexOf('async function fetchArtifactBlob(');
  const helperEnd = client.indexOf('\n  function activeOperation()', helperStart);
  const helper = client.slice(helperStart, helperEnd);
  let blobReads = 0;
  const expiredFetch = async () => ({ ok: false, status: 404, blob: async () => { blobReads += 1; return new Blob(['404 page']); } });
  const fetchExpired = vm.runInNewContext(`(() => { ${helper}; return fetchArtifactBlob; })()`, { apiFetch: expiredFetch, Error });
  await assert.rejects(fetchExpired('expired-id', 'The result could not be saved.'), error => {
    assert.match(error.message, /The result could not be saved/);
    assert.equal(error.code, 'MEDIA_ARTIFACT_UNAVAILABLE');
    return true;
  });
  assert.equal(blobReads, 0, 'an HTTP error body must never be passed to the native save bridge');

  const expected = new Blob(['prepared bytes']);
  const fetchReady = vm.runInNewContext(`(() => { ${helper}; return fetchArtifactBlob; })()`, {
    apiFetch: async () => ({ ok: true, status: 200, blob: async () => expected }), Error, expected,
  });
  assert.equal(await fetchReady('ready-id', 'The result could not be saved.'), expected);
});

test('Media Toolkit recognises an expired artifact when the shared fetch throws on the HTTP error', async () => {
  // officekitDirectFetch throws on a non-OK answer instead of returning it; the status must survive that throw.
  const files = fs.readFileSync('assets/officekit-files.js', 'utf8');
  assert.match(files, /async function officekitDirectFetch[\s\S]*?error\.status = response\.status;\s*throw error;/);
  const helperStart = client.indexOf('async function fetchArtifactBlob(');
  const helperEnd = client.indexOf('\n  function activeOperation()', helperStart);
  const helper = client.slice(helperStart, helperEnd);
  const throwing = status => async () => { const error = Error('Not found'); error.status = status; throw error; };
  for (const status of [404, 410]) {
    const fetchExpired = vm.runInNewContext(`(() => { ${helper}; return fetchArtifactBlob; })()`, { apiFetch: throwing(status), Error });
    await assert.rejects(fetchExpired('expired-id', 'The result could not be saved.'), error => {
      assert.equal(error.message, 'The result could not be saved.');
      assert.equal(error.code, 'MEDIA_ARTIFACT_UNAVAILABLE');
      return true;
    });
  }
  for (const status of [500, undefined]) {
    const fetchBroken = vm.runInNewContext(`(() => { ${helper}; return fetchArtifactBlob; })()`, { apiFetch: throwing(status), Error });
    await assert.rejects(fetchBroken('broken-id', 'The result could not be saved.'), error => {
      assert.equal(error.message, 'The result could not be saved.');
      assert.equal(error.code, undefined);
      return true;
    });
  }
});

test('existing image tools route to the shared workbench while PDF compression keeps its PDF workspace', () => {
  // UI item 20: the image entries open Resize, convert & compress with only their step; Media Toolkit keeps its own page.
  for (const [id, step] of [['image_converter','convert'],['image_resize','resize'],['image_exif_strip','strip']]) {
    assert.match(html, new RegExp(`${id}: \\{ tab: 'image-batch', slice: 'image', sliceView: 'batch:${step}' \\}`));
  }
  assert.match(html, /pdf_compress: \{ tab: 'pdf', pdfTool: 'compress' \}/);
  assert.match(html, /id="media-toolkit-operation"/);
  assert.match(html, /id="media-toolkit-panel"/);
  assert.match(html, /id="media-toolkit-fidelity-warning"/);
  assert.match(script, /Searchable text, links, forms, accessibility structure, and digital signatures are not preserved/);
  assert.match(builder, /officekit-media\.js/);
});

test('media workbench exposes manual automation controls and honest build availability', () => {
  assert.match(html, /selected originals remain unchanged/);
  assert.match(html, /id="media-toolkit-tab-automations"/);
  assert.match(html, /id="media-toolkit-settings-fields"/);
  assert.match(html, /id="media-toolkit-options"/);
  assert.match(html, /Clipboard monitoring/);
  assert.match(html, /id="media-toolkit-clipboard-opt-in"/);
  assert.match(html, /changed clipboard images are optimized locally/);
  assert.match(html, /Bypass next clipboard item/);
  assert.match(html, /Watched folders/);
  assert.match(html, /Grant folder/);
  assert.match(html, /session only/);
  assert.match(html, /CLI and MCP available/);
  assert.match(html, /Contents\/Resources\/binaries\/officekit-media/);
  assert.match(html, /launch that executable with <code>--mcp-server<\/code>/);
  assert.match(html, /photo_prepared\.webp/);
  assert.match(html, /Latest outcome/);
  assert.match(client, /function renderSettings/);
  assert.match(client, /function syncSettingsFromForm/);
  assert.match(client, /media_clipboard_revision/);
  assert.match(client, /media_folder_watch_open/);
  assert.match(client, /function renderFolderWatches/);
  assert.match(html, /id="media-toolkit-zone-list"/);
  assert.match(html, /id="media-toolkit-zone-create"/);
  assert.match(client, /\/api\/media-preset-zones/);
  assert.match(client, /function renderPresetZones/);
  assert.match(client, /Enable for session/);
  assert.match(client, /Use preset/);
  assert.match(client, /media-folder-watches/);
  assert.match(client, /officekit\.media\.clipboardAutomation/);
  assert.match(client, /prepareClipboardImage/);
  assert.match(client, /preserveMetadata: false/);
  assert.match(html, /id="media-toolkit-hotkey-enable"/);
  assert.match(client, /media_clipboard_hotkey_set_enabled/);
  assert.match(html, /id="media-toolkit-finder-install"/);
  assert.match(html, /id="media-toolkit-finder-remove"/);
  assert.match(client, /media_finder_action_status/);
  assert.match(client, /media_finder_action_install/);
  assert.match(client, /media_finder_action_remove/);
  assert.match(client, /numbered|Quick Action is installed/);
  assert.match(client, /officekit-media-clipboard-hotkey/);
  assert.match(client, /explicitHotkey: true/);
  assert.match(client, /original preserved/);
});

test('Media Toolkit labels non-operation workflows that are not implemented yet', () => {
  assert.match(html, /Image watermark overlay/);
  assert.match(html, /id="media-toolkit-format-bar"/);
  assert.match(client, /function renderFormatBar/);
  assert.match(client, /function setResultFormat/);
  assert.match(client, /function renderLocalDefaults/);
  assert.match(client, /api\/media-operation-defaults/);
  assert.match(html, /shared with MCP; only operation values are stored/);
  assert.doesNotMatch(client, /officekit\.media\.operationDefaults\.v1/);
  assert.match(client, /function validLocalDefault/);
  assert.match(client, /image-watermark/);
  assert.match(html, /Additional capabilities not available yet/);
});

test('Media Toolkit drag and drop imports only native opaque file grants', () => {
  assert.match(html, /id="media-toolkit-drop-target"/);
  assert.match(html, /Up to 30 files\./);
  assert.match(client, /media_toolkit_drop_set_enabled/);
  assert.match(client, /data-zone-id/);
  assert.match(client, /handlePresetZoneDrop/);
  assert.match(client, /selection\.presetZoneId \? handlePresetZoneDrop/);
  assert.match(client, /Preparing a separate local copy/);
  assert.match(client, /officekit-media-file-drop/);
  assert.match(client, /api\/file-selections/);
  assert.doesNotMatch(client, /payload\.paths/);
  assert.match(client, /state\.files\.length \+ manifest\.files\.length > 30/);
  assert.match(client, /acceptSelection\(selection, \{ append: true \}\)/);
  assert.match(client, /state\.running \|\| \!\$\('panel'\)\.getClientRects\(\)\.length/);
  assert.match(client, /observer\.observe\(document\.getElementById\('tab-converter'\)/);
  assert.match(client, /\!state\.running/);
  assert.match(client, /devicePixelRatio/);
  assert.match(client, /macOS AppKit and GTK report logical points; Windows WebView2 uses physical client pixels/);
  assert.match(tauriWindowManager, /paths: None,/);
  assert.match(tauriWindowManager, /Do not authorize or serialize them into the webview's drop event/);
  assert.doesNotMatch(tauriWindowManager, /scopes\.allow_file\(path\)/);
  assert.match(tauriWebviewManager, /paths: None,/);
  assert.doesNotMatch(tauriWebviewManager, /scopes\.allow_(file|directory)\(path\)/);
  assert.doesNotMatch(tauriWebviewManager, /paths: Some\(paths\)/);
  assert.match(client, /async function readSelectionManifest\(selection\)/);
  assert.match(client, /ensurePipelineMatchesSelection\(pipeline, manifest\)/);
  assert.match(client, /const manifest = await readSelectionManifest\(selection\);\s+ensurePipelineMatchesSelection\(pipeline, manifest\);\s+selectPinnedPipeline\(pipeline\)/);
});

test('Use settings applies the saved default even when a draft is remembered for that media type', () => {
  const setOperation = client.match(/async function setOperation\(operationId\) \{[\s\S]*?\n  \}/)?.[0] || '';
  assert.ok(setOperation, 'setOperation found');
  const dropDraft = setOperation.indexOf("delete state.kindDrafts[operation.id.split('-')[0]]");
  assert.ok(dropDraft > 0, 'the remembered draft for the kind is dropped');
  assert.ok(dropDraft < setOperation.indexOf('renderOperations()'), 'before renderOperations reads the draft');
});
