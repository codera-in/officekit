// Copy text (OCR), owner-approved mock 2026-12-13: the shared client (officekit-image-text.js), the Screenshot
// editor's Copy text tool (officekit-screenshot-text.js), Images › Image to text, and the markup that wires them.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';
import vm from 'node:vm';

const html = fs.readFileSync('index.html', 'utf8');
const clientSource = fs.readFileSync('assets/officekit-image-text.js', 'utf8');
const toolSource = fs.readFileSync('assets/officekit-screenshot-text.js', 'utf8');
const plain = value => JSON.parse(JSON.stringify(value));

function loadClient(extra = {}) {
  const context = { Blob, FormData, TextEncoder, Intl, officekitApiUrl: path => `http://api${path}`, ...extra };
  vm.runInNewContext(clientSource, context);
  return { context, client: context.officekitImageText };
}

const line = (text, x, y, width = 40, height = 10) => ({ text, x, y, width, height });
const result = (lines = [line('Hello', 2, 2), line('World', 2, 20)], extra = {}) => ({
  text: lines.map(item => item.text).join('\n'), lines, width: 100, height: 50, language: 'en', engine: 'vision', ...extra,
});
const reply = (status, body, { json = true } = {}) => ({
  status, ok: status >= 200 && status < 300,
  json: async () => { if (!json) throw new SyntaxError('not json'); return body; },
});
const png = (name = 'shot.png', bytes = 4) => Object.assign(new Blob([new Uint8Array(bytes)], { type: 'image/png' }), { name });

// ---- the shared client ----

test('validResult accepts the route contract, with or without a language', () => {
  const { client } = loadClient();
  assert.equal(client.validResult(result()), true);
  assert.equal(client.validResult(result([], { text: '', language: null })), true);
  assert.equal(client.validResult(result(undefined, { language: 'zh-Hans' })), true);
  for (const engine of ['vision', 'rapidocr', 'tesseract']) assert.equal(client.validResult(result(undefined, { engine })), true);
});

test('validResult refuses every malformed or out-of-bounds reply', () => {
  const { client } = loadClient();
  const bad = [
    null, 'text', {}, result(undefined, { text: 5 }), result(undefined, { lines: 'x' }),
    result(undefined, { width: 0 }), result(undefined, { height: 1.5 }), result(undefined, { engine: 'cloud' }),
    result(undefined, { language: 'English' }), result(undefined, { language: 7 }),
    result([line('', 0, 0)]), result([line('x'.repeat(4097), 0, 0)]),
    result([line('Hi', -1, 0)]), result([line('Hi', 0, 0, 0)]), result([line('Hi', 0, 0, 10, 0)]),
    result([line('Hi', 70, 0, 40)]), result([line('Hi', 0, 45, 10, 10)]), { ...result(), lines: [null] },
    result(undefined, { text: 'x'.repeat(1024 * 1024 + 1) }),
    result(Array.from({ length: 10_001 }, () => line('a', 0, 0, 1, 1))),
  ];
  bad.forEach((body, index) => assert.equal(client.validResult(body), false, `case ${index}`));
});

test('readImageText posts the image as multipart and returns the checked result', async () => {
  const { client } = loadClient();
  const seen = [];
  const fetch = async (url, init) => { seen.push({ url, init }); return reply(200, result()); };
  const read = await client.readImageText(png('scan.JPG'), fetch);
  assert.deepEqual(plain(read), result());
  assert.equal(seen[0].url, 'http://api/api/image-texts');
  assert.equal(seen[0].init.method, 'POST');
  assert.equal(seen[0].init.cache, 'no-store');
  assert.equal(seen[0].init.body.get('file').name, 'scan.JPG');
  // A blob with no usable name (the editor's render, a paste) goes up as image.png.
  await client.readImageText(new Blob([new Uint8Array(3)], { type: 'image/png' }), fetch);
  assert.equal(seen[1].init.body.get('file').name, 'image.png');
  await client.readImageText(png('notes.avif'), fetch);
  assert.equal(seen[2].init.body.get('file').name, 'image.png');
});

test('readImageText refuses an empty or oversized image before any request', async () => {
  const { client } = loadClient();
  let calls = 0;
  const fetch = async () => { calls += 1; return reply(200, result()); };
  await assert.rejects(client.readImageText(png('a.png', 0), fetch), /up to 64 MiB/);
  await assert.rejects(client.readImageText('not a blob', fetch), /up to 64 MiB/);
  const huge = { size: 64 * 1024 * 1024 + 1 };
  Object.setPrototypeOf(huge, Blob.prototype);
  await assert.rejects(client.readImageText(huge, fetch), /up to 64 MiB/);
  assert.equal(calls, 0);
});

test('readImageText turns every failure into a message fit to show', async () => {
  const { client } = loadClient();
  const fails = async (fetch, pattern) => assert.rejects(client.readImageText(png(), fetch), pattern);
  await fails(async () => reply(503, { detail: 'whatever' }), /^Error: Text reading isn't available on this Mac\.$/);
  await fails(async () => reply(422, { detail: 'This image could not be opened.' }), /This image could not be opened\./);
  await fails(async () => reply(422, { detail: 'x'.repeat(241) }), /The text could not be read/);
  await fails(async () => reply(500, { detail: { nested: true } }), /The text could not be read/);
  await fails(async () => reply(500, null, { json: false }), /The text could not be read/);
  await fails(async () => { throw new TypeError('Failed to fetch'); }, /The text could not be read/);
  await fails(async () => reply(200, null, { json: false }), /The text could not be read/);
  await fails(async () => reply(200, { ...result(), engine: 'cloud' }), /The text could not be read/);
});

test('summary, languageName and chosenText', () => {
  const { client } = loadClient();
  assert.equal(client.summary(result()), '2 lines · English');
  assert.equal(client.summary(result([line('One', 0, 0)], { language: null })), '1 line');
  assert.equal(client.summary(result([], { text: '', language: null })), 'No text found');
  assert.equal(client.summary(null), 'No text found');
  assert.equal(client.languageName('fr'), 'French');
  assert.equal(client.languageName('fr', 'de'), 'Französisch');
  assert.equal(client.languageName('not a code'), '');
  assert.equal(client.languageName(null), '');
  const three = result([line('a', 0, 0), line('b', 0, 12), line('c', 0, 24)]);
  assert.equal(client.chosenText(three, new Set()), 'a\nb\nc');
  assert.equal(client.chosenText(three, null), 'a\nb\nc');
  // Chosen lines come back in reading order, whatever order they were chosen in; stale indexes are dropped.
  assert.equal(client.chosenText(three, new Set([2, 0, 9])), 'a\nc');
  assert.equal(client.chosenText(null, new Set()), '');
});

// ---- the editor tool ----

function element(id, extra = {}) {
  const handlers = new Map(), attrs = {}, classes = new Set();
  return {
    id, hidden: false, disabled: false, textContent: '', dataset: {}, style: {}, children: [], scrollLeft: 0, scrollTop: 0,
    handlers, attrs, classes,
    addEventListener: (type, fn) => handlers.set(type, fn),
    setAttribute: (key, value) => { attrs[key] = String(value); },
    getAttribute: key => attrs[key],
    classList: {
      contains: name => classes.has(name),
      toggle: (name, on) => { if (on) classes.add(name); else classes.delete(name); },
    },
    append(child) { this.children.push(child); },
    getBoundingClientRect: () => ({ left: 0, top: 0, right: 0, bottom: 0, width: 0, height: 0 }),
    ...extra,
  };
}

function loadTool({ bitmap = true, read = async () => result(), copy = async () => {} } = {}) {
  const calls = { reads: 0, copies: [], status: [], hints: [], removeBgOff: 0, crops: 0, strokes: [], fills: [] };
  const nodes = new Map();
  // lastExport is the last saved file (a framed Save includes the frame); the read must never use it (P-004).
  const editor = { bitmap: bitmap ? {} : null, original: 'o1', operations: [], lastExport: { saved: true } };
  const current = { size: 10, current: true };
  // The overlay canvas exists only once the tool has appended it to the stage.
  const node = id => {
    if (id === 'screenshot-text-overlay') return nodes.get(id) || null;
    if (!nodes.has(id)) nodes.set(id, element(id));
    return nodes.get(id);
  };
  node('screenshot-canvas-stage').append = child => nodes.set(child.id, child);
  // The image is drawn at 200×100 on screen for a 100×50 read: every screen pixel is half an image pixel.
  node('screenshot-canvas').getBoundingClientRect = () => ({ left: 0, top: 0, right: 200, bottom: 100, width: 200, height: 100 });
  const bar = node('screenshot-options-bar');
  for (const id of ['screenshot-tool-description', 'screenshot-strip-shapes', 'screenshot-strip-text', 'screenshot-strip-frame']) bar.children.push(node(id));
  node('screenshot-strip-text').hidden = true;
  node('screenshot-strip-frame').hidden = true;
  node('screenshot-text-actions').hidden = true;
  node('screenshot-export-button').classes.add('btn-primary');
  // The rail: Select is the pressed drawing tool until Copy text sets it aside.
  const select = node('screenshot-tool-select');
  select.classList.add = name => select.classes.add(name);
  select.setAttribute('aria-pressed', 'true');
  node('screenshot-toolbar').querySelectorAll = () => [select, node('screenshot-tool-copy-text')];
  const listeners = new Map();
  const context = {
    console, Math, Set, Map, Number, Error, Promise,
    officekitScreenshot: editor,
    document: {
      readyState: 'complete', activeElement: null, body: element('body'),
      getElementById: node,
      addEventListener: (type, fn) => listeners.set(type, fn),
      createElement: () => element('overlay', {
        getContext: () => ({
          clearRect: () => { calls.strokes = []; calls.fills = []; }, setLineDash() {},
          fillRect: (...args) => calls.fills.push(args), strokeRect: (...args) => calls.strokes.push(args),
        }),
      }),
    },
    MutationObserver: class { observe() {} },
    getSelection: () => ({ toString: () => '' }),
    officekitImageText: {
      readImageText: async blob => { calls.reads += 1; calls.blobs = [...(calls.blobs || []), blob]; return read(blob); },
      summary: value => `${value.lines.length} lines`,
      lineCount: count => `${count} ${count === 1 ? 'line' : 'lines'}`,
      chosenText: (value, chosen) => (chosen.size ? [...chosen].sort().map(index => value.lines[index].text) : value.lines.map(item => item.text)).join('\n'),
      FAILED: 'The text could not be read. Try a clearer image.',
    },
    officekitScreenshotCurrentImage: async () => current,
    officekitCopyResultText: async text => { calls.copies.push(text); return copy(text); },
    officekitScreenshotStatus: text => { calls.status.push(text); calls.dock = text; },
    // A null hint re-renders the dock from the editor's state, which drops a passing status message.
    officekitShowScreenshotHint: text => { calls.hints.push(text); if (text === null) calls.dock = 'state'; },
    officekitCancelScreenshotCrop: () => { calls.crops += 1; },
    officekitScreenshotRemoveBackground: { state: { active: true }, deactivate() { calls.removeBgOff += 1; this.state.active = false; } },
  };
  vm.runInNewContext(toolSource, context);
  const key = event => {
    const record = { defaultPrevented: false, stopped: false, metaKey: false, ctrlKey: false, altKey: false, shiftKey: false, ...event };
    listeners.get('keydown')({ ...record, preventDefault() { record.defaultPrevented = true; }, stopImmediatePropagation() { record.stopped = true; } });
    return record;
  };
  const pointer = (type, clientX, clientY, extra = {}) => node('screenshot-canvas-stage').handlers.get(type)({
    button: 0, clientX, clientY, pointerId: 1, shiftKey: false, target: {}, preventDefault() {}, stopPropagation() {}, ...extra,
  });
  return { context, tool: context.officekitScreenshotCopyText, calls, node, editor, key, pointer, listeners, current };
}

const settle = () => new Promise(resolve => setImmediate(resolve));

test('choosing Copy text reads the edited image and shows the strip, the lines and one primary action', async () => {
  const { context, tool, calls, node } = loadTool();
  await tool.activate();
  assert.equal(calls.reads, 1);
  assert.equal(calls.crops, 1, 'a pending crop is cancelled first');
  assert.equal(calls.removeBgOff, 1, 'Remove background steps aside');
  assert.equal(tool.state.active, true);
  assert.equal(node('screenshot-tool-copy-text').attrs['aria-pressed'], 'true');
  assert.equal(node('screenshot-strip-text').hidden, false);
  assert.equal(node('screenshot-strip-shapes').hidden, true, 'other strip controls hide while the tool is on');
  assert.equal(node('screenshot-text-actions').hidden, false);
  assert.equal(node('screenshot-copy-text-button').textContent, 'Copy text');
  assert.equal(node('screenshot-copy-text-button').disabled, false);
  assert.equal(node('screenshot-export-button').classes.has('btn-primary'), false, 'Save steps down to outline');
  assert.equal(node('screenshot-export-button').classes.has('btn-outline'), true);
  assert.equal(node('screenshot-text-summary').textContent, '2 lines');
  // The editor's dock asks the tool for its state while it is on.
  assert.equal(context.officekitScreenshotModeHint(), 'All 2 lines');
  assert.equal(calls.hints.at(-1), null, 'any passing message is cleared so the dock shows it');
  assert.equal(calls.strokes.length, 2, 'each line is outlined');
});

test('Copy text reads the image as edited now, never the last saved file (P-004)', async () => {
  const { tool, calls, current, editor } = loadTool();
  await tool.activate();
  assert.equal(calls.blobs.length, 1);
  assert.equal(calls.blobs[0], current, 'the current edited image is read');
  assert.notEqual(calls.blobs[0], editor.lastExport);
});

test('while Copy text is on, the strip names it and only it is pressed in the rail', async () => {
  const { context, tool, node } = loadTool();
  assert.equal(context.officekitScreenshotModeName(), null);
  await tool.activate();
  assert.equal(context.officekitScreenshotModeName(), 'Copy text');
  assert.equal(node('screenshot-tool-description').textContent, 'Copy text');
  assert.equal(node('screenshot-tool-hint').textContent, '', "the drawing tool's hint is cleared");
  assert.equal(node('screenshot-tool-select').getAttribute('aria-pressed'), 'false');
  assert.equal(node('screenshot-tool-copy-text').getAttribute('aria-pressed'), 'true');
  tool.deactivate();
  assert.equal(context.officekitScreenshotModeName(), null);
  assert.equal(node('screenshot-tool-select').getAttribute('aria-pressed'), 'true', 'the set-aside tool is pressed again');
  assert.equal(node('screenshot-tool-copy-text').getAttribute('aria-pressed'), 'false');
});

test('the editor strip asks the modal tool for its name before the drawing tool', () => {
  const editorSource = fs.readFileSync(new URL('../assets/officekit-screenshot.js', import.meta.url), 'utf8');
  assert.match(editorSource, /const modeName = globalThis\.officekitScreenshotModeName\?\.\(\);\n\s+if \(name\) name\.textContent = modeName \|\| TOOL_NAMES\[type\] \|\| 'Select';\n\s+if \(hint\) hint\.textContent = modeName \? '' :/);
});

test('Copy text with nothing chosen copies all of it; a chosen line copies only that line', async () => {
  const { context, tool, calls, node, pointer } = loadTool();
  await tool.activate();
  await tool.copy();
  assert.deepEqual(calls.copies, ['Hello\nWorld']);
  assert.match(calls.status.at(-1), /Copied 2 lines of text/);
  // The second line is at image (2..42, 20..30), so screen (4..84, 40..60).
  pointer('pointerdown', 10, 50);
  pointer('pointerup', 10, 50);
  assert.deepEqual([...tool.state.chosen], [1]);
  assert.equal(node('screenshot-copy-text-button').textContent, 'Copy 1 line');
  assert.equal(context.officekitScreenshotModeHint(), '1 of 2 lines chosen');
  await tool.copy();
  assert.equal(calls.copies.at(-1), 'World');
  assert.match(calls.status.at(-1), /Copied 1 line of text/);
});

test('click, ⇧-click and a drag box choose lines; a click on the only chosen line or on empty space clears', async () => {
  const { tool, node, pointer } = loadTool();
  await tool.activate();
  pointer('pointerdown', 10, 10); pointer('pointerup', 10, 10);
  assert.deepEqual([...tool.state.chosen], [0]);
  pointer('pointerdown', 10, 50, { shiftKey: true }); pointer('pointerup', 10, 50);
  assert.deepEqual([...tool.state.chosen].sort(), [0, 1]);
  assert.equal(node('screenshot-copy-text-button').textContent, 'Copy 2 lines');
  pointer('pointerdown', 10, 50, { shiftKey: true }); pointer('pointerup', 10, 50);
  assert.deepEqual([...tool.state.chosen], [0], '⇧-click drops a chosen line');
  pointer('pointerdown', 10, 10); pointer('pointerup', 10, 10);
  assert.deepEqual([...tool.state.chosen], [], 'a click on the only chosen line clears');
  // A drag box over both lines (screen 0..150, 0..70) chooses both.
  pointer('pointerdown', 1, 1);
  pointer('pointermove', 150, 70);
  pointer('pointerup', 150, 70);
  assert.deepEqual([...tool.state.chosen].sort(), [0, 1]);
  pointer('pointerdown', 190, 95); pointer('pointerup', 190, 95);
  assert.deepEqual([...tool.state.chosen], [], 'a plain click on empty space clears');
  // A press outside the image does nothing.
  pointer('pointerdown', 500, 500); pointer('pointerup', 500, 500);
  assert.deepEqual([...tool.state.chosen], []);
});

test('lineAt and linesIn work in image pixels', async () => {
  const { tool } = loadTool();
  await tool.activate();
  assert.equal(tool.lineAt({ x: 5, y: 5 }), 0);
  assert.equal(tool.lineAt({ x: 5, y: 15 }), -1);
  assert.equal(tool.lineAt(null), -1);
  assert.deepEqual(plain(tool.linesIn({ x: 0, y: 0 }, { x: 10, y: 5 })), [0]);
  assert.deepEqual(plain(tool.linesIn({ x: 90, y: 45 }, { x: 0, y: 0 })), [0, 1]);
  assert.deepEqual(plain(tool.linesIn({ x: 50, y: 0 }, { x: 99, y: 49 })), []);
});

test('G toggles the tool; Esc clears the choice first, then leaves; ⌘C copies while it is on', async () => {
  const { tool, calls, key, node } = loadTool();
  const press = key({ key: 'g' });
  assert.equal(press.defaultPrevented, true);
  assert.equal(press.stopped, true);
  await settle();
  assert.equal(tool.state.active, true);
  tool.choose([1], false);
  const copyKey = key({ key: 'c', metaKey: true });
  assert.equal(copyKey.stopped, true);
  await settle();
  assert.equal(calls.copies.at(-1), 'World');
  key({ key: 'Escape' });
  assert.equal(tool.state.chosen.size, 0, 'the first Esc clears the choice');
  assert.equal(tool.state.active, true);
  key({ key: 'Escape' });
  assert.equal(tool.state.active, false, 'the second Esc leaves the tool');
  assert.equal(node('screenshot-text-actions').hidden, true);
  assert.equal(node('screenshot-strip-shapes').hidden, false, 'the other strip controls come back');
  assert.equal(node('screenshot-export-button').classes.has('btn-primary'), true, 'Save is primary again');
  key({ key: 'g' });
  await settle();
  key({ key: 'g' });
  assert.equal(tool.state.active, false, 'G again leaves');
});

test('the keys leave typing, other modifiers and a selection alone', async () => {
  const { tool, key, context } = loadTool();
  context.document.activeElement = { tagName: 'INPUT' };
  assert.equal(key({ key: 'g' }).defaultPrevented, false);
  context.document.activeElement = null;
  for (const modifier of ['metaKey', 'ctrlKey', 'altKey', 'shiftKey']) assert.equal(key({ key: 'g', [modifier]: true }).defaultPrevented, false, modifier);
  await tool.activate();
  context.getSelection = () => ({ toString: () => 'selected words' });
  assert.equal(key({ key: 'c', metaKey: true }).defaultPrevented, false, '⌘C copies a real text selection as usual');
});

test('no image means no tool', async () => {
  const { tool, calls, key } = loadTool({ bitmap: false });
  await tool.activate();
  assert.equal(calls.reads, 0);
  assert.equal(key({ key: 'g' }).defaultPrevented, false);
});

test('a hidden editor tab ignores the shortcut and leaves the tool', async () => {
  const { tool, key, node, listeners } = loadTool();
  await tool.activate();
  node('tab-screenshot').classes.add('hidden');
  assert.equal(key({ key: 'g' }).defaultPrevented, false);
  listeners.get('officekit:tab-shown')();
  assert.equal(tool.state.active, false);
});

test('an unavailable reader or a failed read shows the message and leaves the tool', async () => {
  for (const message of ["Text reading isn't available on this Mac.", '']) {
    const { tool, calls } = loadTool({ read: async () => { throw new Error(message); } });
    await tool.activate();
    assert.equal(tool.state.active, false);
    assert.equal(calls.status.at(-1), message || 'The text could not be read. Try a clearer image.');
    assert.notEqual(calls.dock, 'state', 'the failure stays on the dock after the tool leaves');
  }
});

test('an image with no text says so and keeps Copy text disabled', async () => {
  const { context, tool, calls, node } = loadTool({ read: async () => result([], { text: '', language: null }) });
  await tool.activate();
  assert.equal(tool.state.active, true);
  assert.equal(node('screenshot-copy-text-button').disabled, true);
  assert.equal(context.officekitScreenshotModeHint(), 'No text found in this image.');
  await tool.copy();
  assert.deepEqual(calls.copies, []);
});

test('an edit after reading makes Copy text read the image again instead of copying stale text', async () => {
  const { tool, calls, editor } = loadTool();
  await tool.activate();
  editor.operations = [{ type: 'mask' }];
  await tool.copy();
  assert.equal(calls.reads, 2, 'the image is read again');
  assert.deepEqual(calls.copies, [], 'nothing stale is copied');
  assert.equal(tool.state.active, true);
});

test('a read that finishes after the tool was left is dropped', async () => {
  let finish;
  const { tool } = loadTool({ read: () => new Promise(resolve => { finish = resolve; }) });
  const pending = tool.activate();
  await settle();
  tool.deactivate();
  finish(result());
  await pending;
  assert.equal(tool.state.active, false);
  assert.equal(tool.state.result, null);
});

test('a clipboard failure is reported, not thrown', async () => {
  const { tool, calls } = loadTool({ copy: async () => { throw new Error('Clipboard access failed.'); } });
  await tool.activate();
  await tool.copy();
  assert.equal(calls.status.at(-1), 'Clipboard access failed.');
});

// ---- markup and wiring ----

function section(start, end) {
  const from = html.indexOf(start);
  assert.ok(from >= 0, `missing ${start}`);
  return html.slice(from, html.indexOf(end, from) + end.length);
}

test('the rail ends with Copy text after Frame, with the scan-frame icon and its G tip', () => {
  const rail = section('id="screenshot-toolbar"', '</nav>');
  const ids = [...rail.matchAll(/<button[^>]*id="(screenshot-tool-[a-z-]+)"/g)].map(match => match[1]);
  assert.deepEqual(ids.slice(-2), ['screenshot-tool-frame', 'screenshot-tool-copy-text']);
  const button = section('<button type="button" id="screenshot-tool-copy-text"', '</button>');
  assert.match(button, /aria-label="Copy text"/);
  assert.match(button, /data-tip="Copy text · G"/);
  assert.match(button, /class="ok-icon-scan-text"[^>]*aria-hidden="true"/);
  assert.doesNotMatch(button, /data-screenshot-tool=/, 'it is not a drawing tool');
});

test('the strip, the dock group and the shortcut sheet carry Copy text', () => {
  assert.match(section('<span id="screenshot-strip-text"', '</span>\n'), /id="screenshot-strip-text"[^>]*hidden/);
  assert.match(html, /id="screenshot-text-summary"[^>]*role="status"/);
  const group = section('<div id="screenshot-text-actions"', '</div>');
  assert.match(group, /hidden/);
  assert.match(group, /id="screenshot-copy-text-button"[^>]*btn-primary[^>]*>Copy text</);
  const sheet = section('id="screenshot-shortcuts"', '</dialog>');
  assert.match(sheet, /<kbd>G<\/kbd><\/dt><dd>Copy text/);
  // G is free: no other editor shortcut claims it.
  assert.equal((sheet.match(/<kbd>G<\/kbd>/g) || []).length, 1);
});

test('the scripts load in order and ship with the UI', () => {
  const at = name => html.indexOf(`<script src="./assets/${name}"></script>`);
  assert.ok(at('officekit-image-text.js') > at('officekit-results.js'));
  assert.ok(at('officekit-image-text.js') < at('officekit-slice-image.js'));
  assert.ok(at('officekit-screenshot-text.js') > at('officekit-screenshot-autocrop.js'));
  const build = fs.readFileSync('scripts/build-ui-assets.mjs', 'utf8');
  for (const name of ['officekit-image-text.js', 'officekit-screenshot-text.js']) {
    assert.ok(build.includes(`copyFile(path.join(resolvedRoot, 'assets', '${name}'), path.join(stage, '${name}'))`), `the build copies ${name}`);
    assert.ok(fs.existsSync(`dist-ui/assets/${name}`), `${name} is in dist-ui`);
    assert.equal(fs.readFileSync(`dist-ui/assets/${name}`, 'utf8'), fs.readFileSync(`assets/${name}`, 'utf8'), `${name} is current in dist-ui`);
  }
});

// ARCH-3: the client checks replies against the same limits the route enforces.
test('the client limits match the Python engine and route', () => {
  const client = fs.readFileSync('assets/officekit-image-text.js', 'utf8');
  const ocr = fs.readFileSync('officekit/engines/engine_macos_ocr.py', 'utf8');
  const value = (source, pattern) => {
    const match = source.match(pattern);
    assert.ok(match, `found ${pattern}`);
    return Function(`return (${match[1].replace(/_/g, '')});`)();
  };
  assert.equal(value(client, /MAX_LINES = ([\d_]+);/), value(ocr, /^MAX_OCR_OBSERVATIONS = ([\d_]+)/m));
  assert.equal(value(client, /MAX_LINE_LENGTH = ([\d_]+);/), value(ocr, /^MAX_OCR_LINE_LENGTH = ([\d_]+)/m));
  assert.equal(value(client, /MAX_TEXT_BYTES = ([\d_ *]+);/), value(ocr, /^MAX_OCR_TEXT_BYTES = ([\d_ *]+)/m));
  const route = fs.readFileSync('officekit/routes/image.py', 'utf8');
  assert.match(route, /64 MiB input limit/);
  assert.equal(value(client, /MAX_IMAGE_BYTES = ([\d_ *]+);/), 64 * 1024 * 1024);
});

test('choosing any other tool or Remove background ends Copy text', () => {
  assert.match(section('function officekitScreenshotSetTool(tool) {', '\n'), /officekitScreenshotSetTool/);
  assert.match(html, /function officekitScreenshotSetTool\(tool\) \{\n\s+if \(window\.officekitScreenshotCopyText\?\.state\?\.active\) window\.officekitScreenshotCopyText\.deactivate\(\);/);
  assert.match(fs.readFileSync('assets/officekit-screenshot-remove-bg.js', 'utf8'), /officekitScreenshotCopyText\?\.state\?\.active\) root\.officekitScreenshotCopyText\.deactivate\(\)/);
});

test('the scan-frame icon is available to catalogue entries and the text is never logged', () => {
  const css = fs.readFileSync('assets/officekit.input.css', 'utf8');
  assert.match(css, /\.fa-solid\.ok-scan-text::before \{[\s\S]*mask: url\("data:image\/svg\+xml,/);
  for (const source of [clientSource, toolSource]) assert.doesNotMatch(source, /console\.(log|info|debug|warn|error)/);
});

// ---- Images › Image to text ----

// Loads the Images slice the way tests/image-tools-ui.test.mjs does: the shell's extension hook, then the slice.
function loadImages() {
  const hook = html.match(/\/\/ officekit-extensions:start[\s\S]*?\/\/ officekit-extensions:end/)?.[0];
  assert.ok(hook);
  const window = { addEventListener() {}, location: { hash: '' } };
  const context = { window, OFFICEKIT_TOOL_DESTINATIONS: {}, FormData, Blob, TextEncoder, atob, console, URL: { createObjectURL: () => 'blob:x', revokeObjectURL() {} } };
  vm.createContext(context);
  vm.runInContext(`${hook}\n${fs.readFileSync('assets/officekit-slice-image.js', 'utf8')}`, context);
  return window.OfficeKitImageTools;
}

const markupText = markup => (typeof markup === 'string' ? markup : markup.value);
const counted = markup => (markupText(markup).match(/<(button|label)\b[^>]*>/g) || [])
  .filter(tag => !/class="[^"]*\blink\b/.test(tag) && (tag.startsWith('<button') || /class="[^"]*\bbtn\b/.test(tag))).length;

test('Image to text sits under Inspect and routes from its catalogue entry', () => {
  const api = loadImages();
  assert.deepEqual(plain(api.viewForSlug('image-text')), { slug: 'image-text', title: 'Image to text', group: 'Inspect', tool: 'image_text' });
  const catalogue = fs.readFileSync('officekit/tool_catalog/image.py', 'utf8');
  assert.match(catalogue, /"id": "image_text", "search_only": True, "name": "Image to text"[^\n]*"icon": "ok-scan-text"/);
  for (const keyword of ['ocr', 'extract text', 'copy text from image', 'screenshot to text']) assert.ok(catalogue.includes(`"${keyword}"`), keyword);
});

test('Image to text: one Choose image in the drop zone, then Copy text and Download .txt (two buttons)', () => {
  const api = loadImages();
  const empty = markupText(api.viewMarkup('image-text'));
  assert.equal(counted(empty), 1);
  assert.match(empty, /<label class="btn btn-primary">Choose image<input type="file"/);
  assert.match(empty, /paste one \(⌘V\)/);
  assert.doesNotMatch(empty, /ok-action-dock/, 'no bottom bar before an image is chosen');
  const loaded = markupText(api.viewMarkup('image-text', { file: Object.assign(new Blob(['x'], { type: 'image/png' }), { name: 'shot.png' }) }));
  assert.equal(counted(loaded), 2);
  assert.match(loaded, /class="link" data-action="change-file"/, 'Change image is an in-text link');
  assert.match(loaded, /data-action="save-text"[^>]*disabled>Download \.txt</);
  assert.match(loaded, /class="btn btn-primary" data-action="copy-text"[^>]*disabled>Copy text</);
  assert.ok(loaded.indexOf('save-text') < loaded.indexOf('copy-text'), 'the primary action is last');
  assert.match(loaded, /<textarea[^>]*data-role="image-text-output" readonly>/);
  assert.match(loaded, /<img class="image-text__preview" src="blob:x"/);
});

test('an iPhone photo keeps its name, and only Image to text offers to open one', async () => {
  const { client } = loadClient();
  const sent = [];
  const fetch = async (_, options) => { sent.push(options.body.get('file').name); return { ok: false, status: 503 }; };
  for (const name of ['IMG_1.HEIC', 'IMG_2.heif']) await assert.rejects(client.readImageText(png(name), fetch));
  assert.deepEqual(sent, ['IMG_1.HEIC', 'IMG_2.heif']);
  const view = fs.readFileSync('assets/officekit-slice-image.js', 'utf8');
  assert.match(view, /slug === 'image-text' \? \[\.\.\.SUPPORTED_EXTENSIONS, \.\.\.HEIC_EXTENSIONS\] : SUPPORTED_EXTENSIONS/);
  assert.match(view, /if \(slug !== 'image-text' && isHeic\(state\.files\.file\)\) delete state\.files\.file;/);
});
