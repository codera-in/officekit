import assert from 'node:assert/strict';
import { File } from 'node:buffer';
import fs from 'node:fs';
import test from 'node:test';
import vm from 'node:vm';

const html = fs.readFileSync('index.html', 'utf8');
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

test('screenshot editor is discoverable and provides accessible paste, preview, edit, undo and export controls', () => {
  for (const id of [
    'tab-screenshot', 'screenshot-select-button', 'screenshot-paste-button', 'screenshot-file-input',
    'screenshot-canvas', 'screenshot-undo-button', 'screenshot-redo-button', 'screenshot-tool-freehand',
    'screenshot-tool-arrow', 'screenshot-tool-crop', 'screenshot-tool-blur', 'screenshot-tool-mask',
    'screenshot-tool-pixelate', 'screenshot-tool-eraser', 'screenshot-tool-highlight', 'screenshot-tool-text',
    'screenshot-tool-circle', 'screenshot-tool-rectangle', 'screenshot-rotate', 'screenshot-rotate-left',
    'screenshot-zoom-level', 'screenshot-fit-view',
    'screenshot-save-group', 'screenshot-save-menu', 'screenshot-export-button', 'screenshot-copy-button', 'screenshot-clear-button',
    'screenshot-status',
  ]) assert.ok(html.includes(`id="${id}"`), `${id} exists`);
  // The zoom buttons are gone: the readout shows the scale, and + / - and Cmd+0 keys step it (UX-6, decision 16).
  assert.ok(!html.includes('id="screenshot-zoom-in"') && !html.includes('id="screenshot-zoom-out"'), 'zoom buttons are removed');
  assert.match(html, /screenshot_editor: \{ tab: 'screenshot' \}/);
  assert.match(html, /role="application"|aria-label="Screenshot editing canvas"/);
  assert.match(html, /window\.__TAURI__\?\.clipboardManager/);
  assert.match(html, /Paste from clipboard/);
  assert.match(html, /screenshot-editor/);
});

// The button budget (AGENTS.md "Button Limit"): a button counts when it has the btn class and is
// not a text link, a tool-tray item (screenshot-tool), a segmented toggle (aria-pressed) or a tab.
const UNCOUNTED = /\b(?:link|screenshot-tool)\b|role="tab"|aria-pressed=/;
function countedButtons(markup) {
  return [...markup.matchAll(/<(button|summary|a)\b([^>]*)>/gi)]
    .filter(([, , attributes]) => /\bclass="[^"]*\bbtn\b/.test(attributes) && !UNCOUNTED.test(attributes))
    .length;
}
function sectionBetween(startMarker, endMarker) {
  const start = html.indexOf(startMarker);
  const end = html.indexOf(endMarker, start + startMarker.length);
  assert.ok(start >= 0 && end > start, `${startMarker} is present`);
  return html.slice(start, end);
}

test('empty state shows one counted button, Choose image, and nothing else', () => {
  const empty = sectionBetween('<div id="screenshot-source-actions"', '<div id="screenshot-editor-shell"');
  assert.equal(countedButtons(empty), 1, 'the drop zone has one counted button');
  assert.match(empty, /<button\b[^>]*id="screenshot-select-button"[^>]*>Choose image…</, 'the button is Choose image…');
  assert.match(empty, /<a\b[^>]*id="screenshot-capture-button"[^>]*>Capture area</, 'Capture area is a text link');
  assert.match(empty, /<a\b[^>]*id="screenshot-paste-button"[^>]*>Paste from clipboard</, 'Paste from clipboard is a text link');
  assert.doesNotMatch(empty, /id="screenshot-(toolbar|options-bar|canvas)"/, 'no rail, strip or canvas before an image is open');
});

test('loaded editor shows Copy, Save and the image menu, never more than three counted buttons', () => {
  const dock = sectionBetween('<footer id="screenshot-action-dock"', '</footer>');
  // Apply crop is in the dock markup but hidden until a crop is pending, so only Copy and Save show.
  const cropActions = sectionBetween('<div id="screenshot-crop-actions"', '</div>');
  assert.match(cropActions, /^<div id="screenshot-crop-actions"[^>]*\bhidden\b/, 'the crop actions start hidden');
  // The Save format popup is closed until opened, so its options are not on screen and are not counted.
  const savePopup = sectionBetween('<div class="ok-save-options"', '</div>');
  // Remove background's actions are hidden the same way until subjects are being chosen.
  const subjectActions = sectionBetween('<div id="screenshot-subject-actions"', '</div>');
  assert.match(subjectActions, /^<div id="screenshot-subject-actions"[^>]*\bhidden\b/, 'the subject actions start hidden');
  assert.equal(countedButtons(subjectActions), 1, 'Remove background is the one counted button while choosing subjects; Cancel is a link');
  // Copy text's button is hidden the same way until the Copy text tool is on (the editor is exempt from the limit).
  const textActions = sectionBetween('<div id="screenshot-text-actions"', '</div>');
  assert.match(textActions, /^<div id="screenshot-text-actions"[^>]*\bhidden\b/, 'the Copy text action starts hidden');
  assert.equal(countedButtons(textActions), 1, 'Copy text is the one counted button the tool adds');
  const dockOnScreen = dock.replace(cropActions, '').replace(subjectActions, '').replace(textActions, '').replace(savePopup, '');
  assert.equal(countedButtons(dockOnScreen), 2, 'the dock shows Copy and Save (with its caret) outside a crop');
  assert.equal(countedButtons(cropActions), 1, 'Apply crop is the one counted button while cropping; Cancel is a link');
  assert.match(cropActions, /<button\b[^>]*id="screenshot-crop-cancel"[^>]*class="link/, 'Cancel is a link-styled button');
  assert.match(dock, /<button\b[^>]*id="screenshot-copy-button"[^>]*>Copy</, 'Copy is in the dock');
  assert.match(dock, /<button\b[^>]*id="screenshot-export-button"[^>]*>Save</, 'Save is in the dock');
  const topRow = sectionBetween('<div id="screenshot-filebar"', '<div id="screenshot-workspace"');
  const imageMenu = sectionBetween('<details id="screenshot-image-menu"', '</details>');
  assert.equal(countedButtons(topRow.replace(imageMenu, '') + imageMenu.slice(0, imageMenu.indexOf('<div class="absolute'))), 1, 'the top row keeps only the image menu summary');
  assert.equal(countedButtons(dockOnScreen) + 1, 3, 'Copy, Save with its caret, and the image menu make three');
  assert.doesNotMatch(html, /screenshot-more-menu|ok-screenshot-more/, 'the More menu is gone');
  assert.doesNotMatch(topRow, /id="screenshot-select-button"/, 'Choose image is not in the editor');
});

test('Save and its format caret are one counted button and the Save menu offers the four formats', () => {
  const dock = sectionBetween('<footer id="screenshot-action-dock"', '</footer>');
  const saveGroup = sectionBetween('<div id="screenshot-save-group"', '</details>') + '</details>';
  const popup = sectionBetween('<div class="ok-save-options"', '</div>');
  // The caret is a summary without the btn class, so Save plus its caret counts as the one Save button.
  const caret = saveGroup.match(/<summary\b([^>]*)>/i)?.[1] ?? '';
  assert.ok(caret.length > 0, 'the caret is a summary');
  assert.doesNotMatch(caret, /\bbtn\b/, 'the caret has no btn class');
  assert.equal(countedButtons(saveGroup.replace(popup, '')), 1, 'Save plus its caret count as one button');
  for (const format of ['png', 'png-optimized', 'jpeg', 'webp']) {
    assert.match(popup, new RegExp(`<button\\b[^>]*role="menuitemradio"[^>]*data-save-format="${format}"`), `the Save menu offers ${format}`);
  }
  assert.equal([...popup.matchAll(/data-save-format="/g)].length, 4, 'the Save menu offers exactly four formats');
  assert.match(popup, /aria-checked="true"[^>]*data-save-format="png"/, 'PNG lossless is the default');
  assert.doesNotMatch(dock, /<select\b/, 'the format select is gone from the dock');
  assert.match(html, /const OFFICEKIT_SAVE_FORMATS = \{ png: 'PNG', 'png-optimized': 'PNG', jpeg: 'JPEG', webp: 'WebP' \};/);
  assert.match(html, /saveFormat: 'png'/, 'the chosen format is kept in the editor state for the session');
  assert.match(html, /const format = state\.saveFormat;/, 'Save exports in the chosen format');
});

test('image menu holds replace, rotate both ways and clear, and the top row holds undo, redo and zoom', () => {
  const imageMenu = sectionBetween('<details id="screenshot-image-menu"', '</details>');
  for (const id of ['screenshot-replace-image-button', 'screenshot-rotate', 'screenshot-rotate-left', 'screenshot-clear-button']) {
    assert.ok(imageMenu.includes(`id="${id}"`), `${id} is in the image menu`);
  }
  assert.match(imageMenu, />Rotate 90° right</);
  assert.match(imageMenu, />Rotate 90° left</);
  assert.match(imageMenu, />Clear image</);
  const topRow = sectionBetween('<div id="screenshot-filebar"', '<div id="screenshot-workspace"');
  for (const id of ['screenshot-undo-button', 'screenshot-redo-button', 'screenshot-zoom-level', 'screenshot-fit-view']) {
    assert.ok(topRow.includes(`id="${id}"`), `${id} is in the top row`);
  }
});

test('the rail, the options strip and the dock are shown and hidden with the hidden attribute', () => {
  const tab = sectionBetween('<section id="tab-screenshot"', '\n        <div id="legacy-tool-pages"');
  for (const id of ['screenshot-editor-shell', 'screenshot-toolbar', 'screenshot-filebar', 'screenshot-options-bar', 'screenshot-action-dock']) {
    const tag = tab.match(new RegExp(`<[^>]*\\bid="${id}"[^>]*>`))?.[0] ?? '';
    assert.ok(tag.length > 0, `${id} is in the tab`);
    if (id !== 'screenshot-options-bar') assert.match(tag, /\shidden>/, `${id} starts hidden`);
  }
  assert.doesNotMatch(html, /getElementById\('screenshot-(filebar|toolbar|editor-shell|action-dock|canvas|source-actions|selection)'\)\.classList/, 'the editor toggles its parts with the hidden attribute');
  const css = fs.readFileSync('assets/officekit.input.css', 'utf8');
  assert.match(css, /#tab-screenshot \[hidden\]\s*\{\s*display:\s*none\s*!important;?\s*\}/);
  assert.doesNotMatch(css, /#screenshot-options-bar > \*\s*\{\s*display:\s*inline-flex/, 'the strip no longer forces inline-flex on its children');
  assert.doesNotMatch(css, /max-height:\s*66vh|min-height:\s*min\(66vh/, 'the stage is no longer capped at 66vh');
  assert.match(css, /#screenshot-canvas-stage \{ flex: 1 1 0; min-height: 0; \}/, 'the stage fills the remaining height');
  assert.match(css, /#screenshot-file-name, #screenshot-dimensions \{[^}]*text-overflow: ellipsis/, 'the image name truncates at 1100 px');
});

test('the editor drops the More menu, Pan, Delete selected and the annotation list from its markup', () => {
  const tab = sectionBetween('<section id="tab-screenshot"', '\n        <div id="legacy-tool-pages"');
  for (const id of ['screenshot-tool-pan', 'screenshot-delete-button', 'screenshot-object-list', 'screenshot-more-menu', 'screenshot-media-toolkit-button', 'screenshot-empty-state']) {
    assert.doesNotMatch(tab, new RegExp(`\\bid="${id}"`), `${id} is gone`);
  }
});

test('the screenshot shortcut picker lives in Settings › Screenshots, next to the capture bar', () => {
  const tab = sectionBetween('<section id="tab-screenshot"', '\n        <div id="legacy-tool-pages"');
  assert.doesNotMatch(tab, /id="screenshot-shortcut"/, 'the empty state shows only the drop zone');
  const pane = sectionBetween('data-settings-pane="screenshots"', 'data-settings-pane="dictation"');
  assert.match(pane, /<div id="screenshot-shortcut-row" class="ok-gs-row">[\s\S]*?<strong>Take a screenshot from any app<\/strong>[\s\S]*?<select id="screenshot-shortcut"[\s\S]*?<option value="1">⌘⇧6<\/option>[\s\S]*?<option value="2">⌃⇧S<\/option>[\s\S]*?<option value="0">Off<\/option>/, 'Screenshots holds the labelled picker with the three choices');
  assert.ok(pane.indexOf('id="screenshot-shortcut-row"') < pane.indexOf('id="screenshot-capture-bar-settings"'), 'the shortcut comes before the capture bar');
  // The picker is static markup now: the General settings script no longer moves it when it rebuilds.
  const settings = fs.readFileSync('assets/officekit-general-settings.js', 'utf8');
  assert.doesNotMatch(settings, /screenshot-shortcut-row/);
});

test('screenshot editor controls expose hover tooltips and shape menus use an opaque theme surface', () => {
  const rail = sectionBetween('<nav id="screenshot-toolbar"', '</nav>');
  const top = sectionBetween('<div id="screenshot-filebar"', '<div id="screenshot-workspace"');
  const strip = sectionBetween('<div id="screenshot-options-bar"', '<section class="flex min-h-0 flex-1 flex-col" aria-label="Screenshot preview">');
  const interactiveControls = [...`${rail}${top}${strip}`.matchAll(/<(button|summary|select|input)\b([^>]*)>/gi)];
  assert.ok(interactiveControls.length >= 30, 'all annotation, adjustment, and history and zoom controls are covered');
  for (const [, tag, attributes] of interactiveControls) {
    // A colour input is a visually hidden picker inside a labelled swatch; the swatch label carries the tooltip.
    if (tag === 'input' && /type="color"/.test(attributes)) continue;
    // The rail's tools carry one styled name-and-shortcut tip (data-tip) in place of a native title (UI item 7).
    assert.match(attributes, /\b(?:title|data-tip)=(?:"[^"]+"|'[^']+')/, `${tag} has a descriptive hover tooltip`);
  }
  const pickers = [...strip.matchAll(/<input[^>]*type="color"/g)].length;
  assert.equal([...strip.matchAll(/<label class="ok-swatch ok-swatch--custom" title="[^"]+">/g)].length, pickers, 'each colour picker has a titled swatch label');
  const css = fs.readFileSync('assets/officekit.input.css', 'utf8');
  assert.match(css, /#screenshot-toolbar details > div\s*\{[^}]*background:\s*var\(--ok-bg\)\s*!important/);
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

test('native screenshot copy writes image pixels to Tauri clipboard and closes native resources', async () => {
  const context = loadClient(async () => { throw new Error('not used'); });
  const calls = [];
  const rgba = new Uint8ClampedArray([1, 2, 3, 255]);
  const bitmap = { width: 1, height: 1, close: () => calls.push('bitmap-close') };
  context.createImageBitmap = async blob => {
    assert.equal(blob.type, 'image/png');
    return bitmap;
  };
  context.document = {
    createElement: name => {
      assert.equal(name, 'canvas');
      return {
        width: 0,
        height: 0,
        getContext: () => ({
          drawImage: image => assert.equal(image, bitmap),
          getImageData: () => ({ data: rgba }),
        }),
      };
    },
  };
  const nativeClipboard = { writeImage: async image => calls.push(['write', image]) };
  const nativeImage = {
    new: async (pixels, width, height) => {
      assert.deepEqual([...pixels], [1, 2, 3, 255]);
      assert.equal(width, 1);
      assert.equal(height, 1);
      return { close: async () => calls.push('image-close') };
    },
  };

  await context.officekitWriteScreenshotClipboardImage(
    new Blob(['encoded-png'], { type: 'image/png' }), nativeClipboard, nativeImage, null, null,
  );

  assert.equal(calls[0][0], 'write');
  assert.deepEqual(calls.slice(1), ['image-close', 'bitmap-close']);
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
  await context.officekitWriteScreenshotClipboardImage(blob, null, null, webClipboard, ClipboardItemStub);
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
    'clipboard-manager:allow-read-image',
    'clipboard-manager:allow-write-image',
  ]);
});

test('the options strip has a markup slot for every control in the STRIP table, and blur has no strength slider', async () => {
  const { officekitScreenshotStripControls: CONTROLS } = loadStripTables();
  const strip = sectionBetween('<div id="screenshot-options-bar"', '<section class="flex min-h-0 flex-1 flex-col" aria-label="Screenshot preview">');
  for (const control of CONTROLS) {
    assert.ok(strip.includes(`id="screenshot-strip-${control}"`), `the strip has a ${control} slot`);
  }
  assert.doesNotMatch(html, /id="screenshot-blur-radius"|id="screenshot-blur-value"|>Blur strength/, 'the blur range is gone from the UI');
  assert.doesNotMatch(html, /screenshot-(mask|outer)-color|screenshot-(stroke|outer)-width/, 'the Main, Outer and number boxes are gone');
  assert.match(strip, /data-width-preset="S"[\s\S]*data-width-preset="XL"/, 'Width has S M L XL presets');
  assert.match(strip, /id="screenshot-delete-link"[^>]*>Delete</, 'Delete is a link in the strip');
  assert.match(strip, /id="screenshot-position-link"[^>]*>Position…</, 'Position… is a link in the strip');
});

// Loads the strip table from the asset in a sandbox, the same way the Node editor tests do.
function loadStripTables() {
  const context = { console, TextEncoder, document: { getElementById: () => ({ style: {}, addEventListener() {} }), querySelectorAll: () => [], createElement: () => ({}) }, officekitScreenshot: { width: 0, height: 0, operations: [], undo: [], redo: [], tool: 'select', bitmap: null } };
  vm.runInNewContext(fs.readFileSync('assets/officekit-screenshot.js', 'utf8'), context);
  return context;
}
