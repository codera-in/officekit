import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';
import vm from 'node:vm';
import { mediaCodeSource } from '../scripts/build-app-ui.mjs';

// The parts of 1.0.190's Media Toolkit that still ship as they were: the operation rules the build cuts out of
// assets/officekit-media.js (scripts/build-app-ui.mjs mediaCodeSource: defaults, task tiles, format labels), the
// import engine's refusal of YouTube and X pages, and the vendored Tauri drop handling that never gives the page a
// path. The page code of assets/officekit-media.js is not used any more; the new page is tested in
// tests/app-media.test.mjs, tests/app-media-parity.test.mjs and ui-tests/media-real.spec.mjs.
const read = path => fs.readFileSync(new URL(`../${path}`, import.meta.url), 'utf8');
const client = read('assets/officekit-media.js');
const MC = vm.runInNewContext(`${mediaCodeSource(client)}\nOfficeKitMediaCode`, {});
const tileOps = Object.values(MC.taskTiles).flat().flatMap(tile => [...tile.ops]);
const tauriWindowManager = read('src-tauri/vendor/tauri/src/manager/window.rs');
const tauriWebviewManager = read('src-tauri/vendor/tauri/src/manager/webview.rs');

test('every catalogue operation has a task tile and the tile copy names no removed controls', () => {
  const catalogue = read('officekit/engines/engine_media_capabilities.py');
  const ids = [...catalogue.matchAll(/^\s+\("((?:image|video|pdf|audio)-[a-z-]+)", "/gm)].map(match => match[1]);
  assert.ok(ids.length >= 28, `found ${ids.length} operations in the catalogue`);
  for (const id of ids) assert.ok(tileOps.includes(id), `operation ${id} is reachable from a task tile`);
  const tiles = client.slice(client.indexOf('const taskTiles = {'), client.indexOf('const variantLabels'));
  assert.doesNotMatch(tiles, /Aspect ratio/, 'crop takes a pixel rectangle, not an aspect ratio');
});

test('result formats read as names, and M4V is called MP4 only when no real MP4 is offered', () => {
  const { formatLabel } = MC;
  assert.equal(formatLabel('m4v', ['m4v', 'mov']), 'MP4 (.m4v)');
  assert.equal(formatLabel('m4v', ['m4v', 'mov', 'mp4']), 'M4V', 'two different "MP4" entries would be confusing');
  assert.equal(formatLabel('mp4', ['m4v', 'mp4']), 'MP4');
  assert.equal(formatLabel('jpeg', ['jpeg']), 'JPEG');
  assert.equal(formatLabel('x265', ['x265']), 'HEVC (x265)');
  assert.equal(formatLabel('unknownformat', []), 'UNKNOWNFORMAT');
});

test('the import engine refuses YouTube and X pages in plain words', () => {
  const engine = read('officekit/engines/engine_media_import.py');
  assert.match(engine, /STREAMING_PAGE_SITES = \{"youtube\.com": "YouTube", "youtu\.be": "YouTube", "x\.com": "X", "twitter\.com": "X"\}/);
  assert.match(engine, /This is a \{site\} page, not a video file\. OfficeKit can't download from YouTube or X\./);
});

test('Media Toolkit rules contain all desktop transform operation IDs', () => {
  for (const id of [
    'image-optimize','image-fit-size','image-convert','image-resize','image-crop','image-strip-metadata','image-watermark',
    'video-optimize','video-hevc-convert','video-fit-size','video-crop','video-resize','video-speed','video-mute','video-to-gif',
    'pdf-lossless-compress','pdf-visual-optimize','pdf-fit-size','pdf-crop',
    'audio-optimize','audio-convert','audio-fit-size','audio-normalize','audio-artwork',
  ]) {
    assert.ok(Object.hasOwn(MC.defaults, id), `operation ${id} has its default settings`);
    assert.ok(tileOps.includes(id), `operation ${id} has a task tile`);
  }
});

test('a drop on the window never gives the page a file path', () => {
  assert.match(tauriWindowManager, /paths: None,/);
  assert.match(tauriWindowManager, /Do not authorize or serialize them into the webview's drop event/);
  assert.doesNotMatch(tauriWindowManager, /scopes\.allow_file\(path\)/);
  assert.match(tauriWebviewManager, /paths: None,/);
  assert.doesNotMatch(tauriWebviewManager, /scopes\.allow_(file|directory)\(path\)/);
  assert.doesNotMatch(tauriWebviewManager, /paths: Some\(paths\)/);
  // The new page takes the selection id the shell hands over, and asks the local service for the file list.
  const wire = read('ui/wire/media.js');
  assert.doesNotMatch(wire, /payload\.paths|\.paths\b/);
  assert.match(wire, /api\(`\/api\/file-selections\/\$\{encodeURIComponent\(sel\.id\)\}`/);
});
