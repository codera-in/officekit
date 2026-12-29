import assert from 'node:assert/strict';
import { File } from 'node:buffer';
import fs from 'node:fs';
import test from 'node:test';
import vm from 'node:vm';

// Migrated from the 1.0.190 UI's tests. The editor's page code still ships: the build cuts it out of legacy/index.html
// (from the client block to bindScreenshotEditor) and runs it whole in the app bundle (screenshotEditorSource in
// scripts/build-app-ui.mjs). Only that cut is read here, so every assertion is about code that ships. The editor's
// markup is ui/wire/screenshot.js now; its tests are in tests/app-screenshot-parity.test.mjs.
const legacy = fs.readFileSync('legacy/index.html', 'utf8');
const html = legacy.slice(legacy.indexOf('/* SCREENSHOT EDITOR CLIENT START */'), legacy.indexOf('let currentExtractedData = null;'));
const client = html.match(/\/\* SCREENSHOT EDITOR CLIENT START \*\/([\s\S]*?)\/\* SCREENSHOT EDITOR CLIENT END \*\//)?.[1];

function loadClient(fetch) {
  assert.ok(client, 'the screenshot editor client helper exists');
  const context = {
    fetch,
    officekitApiUrl: path => `http://127.0.0.1:8000${path}`,
    FormData,
    Blob,
    File,
    TextEncoder,
    Uint8Array,
    Buffer: undefined,
  };
  vm.runInNewContext(client, context);
  return context;
}

function sectionBetween(startMarker, endMarker) {
  const start = html.indexOf(startMarker);
  const end = html.indexOf(endMarker, start + startMarker.length);
  assert.ok(start >= 0 && end > start, `${startMarker} is present`);
  return html.slice(start, end);
}

test('the editor keeps the chosen save format for the session and Save exports in it', () => {
  assert.match(html, /const OFFICEKIT_SAVE_FORMATS = \{ png: 'PNG', 'png-optimized': 'PNG', jpeg: 'JPEG', webp: 'WebP' \};/);
  assert.match(html, /saveFormat: 'png'/, 'the chosen format is kept in the editor state for the session');
  assert.match(html, /const format = state\.saveFormat;/, 'Save exports in the chosen format');
});

test('the editor shows and hides its parts with the hidden attribute, never a class', () => {
  assert.doesNotMatch(html, /getElementById\('screenshot-(filebar|toolbar|editor-shell|action-dock|canvas|source-actions|selection)'\)\.classList/);
});

test('the client counts a rotate like the engine: one full pass of work, quarter_turns 1 to 3, sides swap only for odd turns (ARCH-1)', () => {
  const block = html.slice(html.indexOf('function officekitValidateScreenshotOperations'), html.indexOf('function officekitValidateScreenshotOperations') + 2500);
  assert.match(block, /if \(type === 'rotate'\)/, 'the validator has a rotate branch');
  assert.match(block, /const turns = operation\.quarter_turns \?\? 1;/, 'an absent quarter_turns is a single clockwise turn');
  assert.match(block, /turns > 3/, 'more than three quarter turns is refused');
  assert.match(block, /work \+= width \* height;/, 'a rotate adds one pass over the frame to the work budget');
  assert.match(block, /if \(turns % 2\) \{ const swap = width; width = height; height = swap; \}/, 'the frame swaps only for an odd number of turns');
});

test('screenshot client sends original bytes and ordered operations to the authenticated local API', async () => {
  const calls = [];
  const bytes = Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 13, 10, 26, 10, 1]);
  const context = loadClient(async (url, options) => {
    calls.push({ url, options });
    return {
      ok: true,
      headers: { get: name => name.toLowerCase() === 'content-type' ? 'image/jpeg' : null },
      blob: async () => new Blob([Uint8Array.from([0xff, 0xd8, 0xff, 0xd9])], { type: 'image/jpeg' }),
    };
  });
  const input = new Blob([bytes], { type: 'image/png' });
  Object.defineProperty(input, 'name', { value: 'clipboard.png' });
  const operations = [
    { type: 'crop', x: 2, y: 3, width: 20, height: 10 },
    { type: 'mask', x: 1, y: 1, width: 4, height: 4, color: '#201A2B' },
  ];

  const result = await context.officekitEditScreenshot(input, operations, 'jpeg');

  assert.equal(result.fileName, 'screenshot-edited.jpg');
  assert.equal(result.contentType, 'image/jpeg');
  assert.equal(calls.length, 1);
  assert.equal(calls[0].url, 'http://127.0.0.1:8000/api/screenshot/edit');
  assert.equal(calls[0].options.method, 'POST');
  const form = calls[0].options.body;
  assert.equal(form.get('file').name, 'clipboard.png');
  assert.equal(form.get('format'), 'jpeg');
  assert.deepEqual(JSON.parse(form.get('operations')), operations);
});

test('screenshot client rejects invalid file, operation bounds, formats, MIME, signatures and output limits', async () => {
  let calls = 0;
  const context = loadClient(async () => { calls += 1; throw new Error('must not fetch'); });
  const file = new Blob(['image'], { type: 'image/png' });
  const valid = [{ type: 'mask', x: 0, y: 0, width: 1, height: 1, color: '#000000' }];
  await assert.rejects(context.officekitEditScreenshot(null, valid, 'png'), /select an image/i);
  await assert.rejects(context.officekitEditScreenshot(file, [], 'png'), /operation/i);
  await assert.rejects(context.officekitEditScreenshot(file, Array.from({ length: 51 }, () => valid[0]), 'png'), /50/i);
  await assert.rejects(context.officekitEditScreenshot(file, valid, 'gif'), /format/i);
  assert.equal(calls, 0);

  const wrongMime = loadClient(async () => ({ ok: true, headers: { get: () => 'application/json' }, blob: async () => new Blob(['no']) }));
  await assert.rejects(wrongMime.officekitEditScreenshot(file, valid, 'png'), /unexpected image format/i);
  const wrongSignature = loadClient(async () => ({ ok: true, headers: { get: () => 'image/png' }, blob: async () => new Blob(['not png'], { type: 'image/png' }) }));
  await assert.rejects(wrongSignature.officekitEditScreenshot(file, valid, 'png'), /invalid image/i);
  const empty = loadClient(async () => ({ ok: true, headers: { get: () => 'image/png' }, blob: async () => new Blob([]) }));
  await assert.rejects(empty.officekitEditScreenshot(file, valid, 'png'), /empty/i);
});

test('screenshot client accepts a WebP response by MIME type and RIFF/WEBP signature, and names the .webp file', async () => {
  const file = new Blob(['image'], { type: 'image/png' });
  const valid = [{ type: 'mask', x: 0, y: 0, width: 1, height: 1, color: '#000000' }];
  const webpBytes = Uint8Array.from([82, 73, 70, 70, 20, 0, 0, 0, 87, 69, 66, 80, 86, 80, 56, 76]);
  const accepted = loadClient(async () => ({ ok: true, headers: { get: () => 'image/webp' }, blob: async () => new Blob([webpBytes], { type: 'image/webp' }) }));
  const result = await accepted.officekitEditScreenshot(file, valid, 'webp');
  assert.equal(result.fileName, 'screenshot-edited.webp');
  assert.equal(result.contentType, 'image/webp');
  // A WAVE file is also a RIFF container; only the WEBP form type counts.
  const wave = Uint8Array.from([82, 73, 70, 70, 20, 0, 0, 0, 87, 65, 86, 69, 102, 109, 116, 32]);
  const notWebp = loadClient(async () => ({ ok: true, headers: { get: () => 'image/webp' }, blob: async () => new Blob([wave], { type: 'image/webp' }) }));
  await assert.rejects(notWebp.officekitEditScreenshot(file, valid, 'webp'), /invalid image/i);
  const wrongMimeForWebp = loadClient(async () => ({ ok: true, headers: { get: () => 'image/png' }, blob: async () => new Blob([webpBytes]) }));
  await assert.rejects(wrongMimeForWebp.officekitEditScreenshot(file, valid, 'webp'), /unexpected image format/i);
});

test('the client validator accepts line breaks in text, caps them at twenty lines and still rejects other control characters', () => {
  const source = sectionBetween('function officekitValidateScreenshotOperations', 'async function officekitRenderScreenshotPreview');
  const context = { TextEncoder };
  vm.runInNewContext(source, context);
  const textOperation = value => [{ type: 'text', x: 0, y: 0, width: 40, height: 40, color: '#000000', text: value }];
  assert.deepEqual({ ...context.officekitValidateScreenshotOperations(textOperation('one\ntwo'), 100, 100) }, { width: 100, height: 100 });
  assert.deepEqual({ ...context.officekitValidateScreenshotOperations(textOperation(Array.from({ length: 20 }, () => 'a').join('\n')), 100, 100) }, { width: 100, height: 100 });
  for (const value of [Array.from({ length: 21 }, () => 'a').join('\n'), 'one\x01two', 'one\ttwo', 'one\x00two', 'one\rtwo', 'one\x7ftwo', 'x'.repeat(201)]) {
    assert.throws(() => context.officekitValidateScreenshotOperations(textOperation(value), 100, 100), /annotation/, JSON.stringify(value).slice(0, 40));
  }
});

test('clipboard is read only after the explicit user action and editor cleanup releases image resources', () => {
  const pasteHandler = html.match(/async function officekitPasteScreenshotFromClipboard\(\) \{[\s\S]*?\n        \}/)?.[0];
  assert.ok(pasteHandler, 'clipboard read is contained in an explicit button handler');
  assert.match(pasteHandler, /officekitReadScreenshotClipboardFile/);
  assert.match(html, /window\.__TAURI__\?\.clipboardManager/);
  assert.match(html.slice(html.indexOf('async function officekitReadScreenshotClipboardFile'), html.indexOf('async function officekitWriteScreenshotClipboardImage')), /image\/(png|jpeg)/);
  assert.match(html, /function clearScreenshotEditor/);
  assert.match(html, /URL\.revokeObjectURL/);
  assert.match(html, /addEventListener\('paste'/);
  assert.match(html, /addEventListener\('keydown'/);
});

test('native screenshot paste converts a bounded Tauri clipboard image to a PNG file', async () => {
  const context = loadClient(async () => { throw new Error('not used'); });
  const receivedPixels = [];
  const clipboardPng = new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]);
  context.ImageData = class ImageData {
    constructor(data, width, height) { this.data = data; this.width = width; this.height = height; }
  };
  context.document = {
    createElement: name => {
      assert.equal(name, 'canvas');
      return {
        width: 0,
        height: 0,
        getContext: () => ({ putImageData: imageData => receivedPixels.push(imageData) }),
        toBlob: callback => callback(new Blob([clipboardPng], { type: 'image/png' })),
      };
    },
  };
  let rgbaCalls = 0;
  const nativeClipboard = {
    readImage: async () => ({
      size: async () => ({ width: 2, height: 1 }),
      rgba: async () => { rgbaCalls += 1; return new Uint8Array([1, 2, 3, 255, 4, 5, 6, 255]); },
      close: async () => { receivedPixels.push('closed'); },
    }),
  };

  const file = await context.officekitReadScreenshotClipboardFile(nativeClipboard, null);

  assert.equal(file.name, 'pasted-screenshot.png');
  assert.equal(file.type, 'image/png');
  assert.deepEqual([...new Uint8Array(await file.arrayBuffer())], [...clipboardPng]);
  assert.equal(rgbaCalls, 1);
  assert.equal(receivedPixels[0].width, 2);
  assert.equal(receivedPixels[0].height, 1);
  assert.equal(receivedPixels[1], 'closed');
});

test('native screenshot paste rejects excessive dimensions before reading RGBA and keeps the browser fallback', async () => {
  const context = loadClient(async () => { throw new Error('not used'); });
  let rgbaCalls = 0;
  const oversizedNative = {
    readImage: async () => ({
      size: async () => ({ width: 4097, height: 4096 }),
      rgba: async () => { rgbaCalls += 1; return new Uint8Array(); },
    }),
  };
  await assert.rejects(
    context.officekitReadScreenshotClipboardFile(oversizedNative, null),
    /16 million pixels/i,
  );
  assert.equal(rgbaCalls, 0, 'oversized clipboard images are rejected before allocating RGBA bytes');

  const browserBlob = new Blob([new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10])], { type: 'image/png' });
  const browserClipboard = {
    read: async () => [{
      types: ['text/plain', 'image/png'],
      getType: async type => type === 'image/png' ? browserBlob : null,
    }],
  };
  const fallbackFile = await context.officekitReadScreenshotClipboardFile(
    { readImage: async () => { throw new Error('No image on native clipboard'); } },
    browserClipboard,
  );
  assert.equal(fallbackFile.name, 'pasted-screenshot.png');
  assert.equal(fallbackFile.type, 'image/png');
});

test('copy in the app sends the encoded PNG to the shell as one string, never raw pixels', async () => {
  const context = loadClient(async () => { throw new Error('not used'); });
  Object.assign(context, { btoa, Uint8Array });
  // Raw pixels cross to the shell as JSON, one number at a time, and froze the window on a phone photo (P-296).
  context.createImageBitmap = async () => { throw new Error('a PNG is not decoded in the page'); };
  const calls = [], bytes = Uint8Array.from({ length: 70_000 }, (_, i) => i % 256);
  const invoke = async (command, args) => { calls.push([command, args]); return null; };
  await context.officekitWriteScreenshotClipboardImage(new Blob([bytes], { type: 'image/png' }), invoke, null, null);
  assert.equal(calls.length, 1);
  assert.equal(calls[0][0], 'result_copy_image');
  assert.deepEqual(Object.keys(calls[0][1]), ['base64Data']);
  assert.equal(calls[0][1].base64Data, Buffer.from(bytes).toString('base64'));
});

test('copy refuses an image that is too large before anything is sent to the shell', async () => {
  const context = loadClient(async () => { throw new Error('not used'); });
  let sent = 0, closed = 0;
  const invoke = async () => { sent += 1; };
  Object.assign(context, { btoa, Uint8Array, createImageBitmap: async () => ({ width: 4001, height: 4000, close: () => { closed += 1; } }) });
  context.document = { createElement: () => { throw new Error('no canvas is made for it'); } };
  await assert.rejects(context.officekitWriteScreenshotClipboardImage({ type: 'image/png', size: 64 * 1024 * 1024 + 1 }, invoke, null, null), /too large to copy/);
  await assert.rejects(context.officekitWriteScreenshotClipboardImage({ type: 'image/jpeg', size: 10 }, invoke, null, null), /16 million pixels/);
  assert.equal(sent, 0);
  assert.equal(closed, 1);
});

test('copy turns another image type into a PNG first and passes on what the shell refused', async () => {
  const context = loadClient(async () => { throw new Error('not used'); });
  let closed = 0, sent = '';
  Object.assign(context, { btoa, Uint8Array, createImageBitmap: async () => ({ width: 2, height: 1, close: () => { closed += 1; } }) });
  context.document = { createElement: () => ({ getContext: () => ({ drawImage: () => {} }), toBlob: done => done(new Blob(['png'], { type: 'image/png' })) }) };
  const jpeg = new Blob(['jpeg'], { type: 'image/jpeg' });
  await context.officekitWriteScreenshotClipboardImage(jpeg, async (_, args) => { sent = args.base64Data; }, null, null);
  assert.equal(sent, Buffer.from('png').toString('base64'));
  assert.equal(closed, 1);
  await assert.rejects(context.officekitWriteScreenshotClipboardImage(jpeg, async () => { throw 'Clipboard access failed.'; }, null, null), /Clipboard access failed\./);
});

test('screenshot copy falls back to browser clipboard and reports empty clipboard as no image', async () => {
  const context = loadClient(async () => { throw new Error('not used'); });
  const blob = new Blob(['encoded-png'], { type: 'image/png' });
  let copied;
  class ClipboardItemStub {
    constructor(items) { this.items = items; }
  }
  const webClipboard = {
    write: async items => { copied = items[0]; },
  };
  await context.officekitWriteScreenshotClipboardImage(blob, null, webClipboard, ClipboardItemStub);
  assert.ok(copied instanceof ClipboardItemStub);
  assert.equal(copied.items['image/png'], blob);

  assert.equal(await context.officekitReadScreenshotClipboardFile(null, { read: async () => [] }), null);
});

test('Tauri registers only the explicit native image clipboard permissions used by screenshot editing', () => {
  const cargo = fs.readFileSync('src-tauri/Cargo.toml', 'utf8');
  const rust = fs.readFileSync('src-tauri/src/lib.rs', 'utf8');
  const capability = JSON.parse(fs.readFileSync('src-tauri/capabilities/default.json', 'utf8'));
  assert.match(cargo, /^tauri-plugin-clipboard-manager\s*=\s*"2\./m);
  assert.match(rust, /\.plugin\(tauri_plugin_clipboard_manager::init\(\)\)/);
  assert.deepEqual(capability.permissions, [
    'core:event:default',
    // The slim top bar is the title bar: it drags the window and zooms it on double-click.
    'core:window:allow-start-dragging',
    'core:window:allow-toggle-maximize',
    // The redesign's top bar zooms through Tauri's own drag region (79c9537).
    'core:window:allow-internal-toggle-maximize',
    'clipboard-manager:allow-read-image',
  ]);
});
