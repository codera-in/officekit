import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';
import vm from 'node:vm';
import { SCREENSHOT_MODULES } from '../scripts/build-app-ui.mjs';

// The 1.0.190 Screenshot Editor's markup tests, carried over to the redesign. Its code still runs whole (see
// tests/app-screenshot.test.mjs, tests/screenshot-*.test.mjs); the markup it runs on is ui/wire/screenshot.js now, in the
// prototype's look (ui/screenshot-editor.css). The markup is built here by running the file's own helpers, so a
// control that the helpers stop producing fails these tests.
const read = p => fs.readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');
const wire = read('ui/wire/screenshot.js');
const css = read('ui/screenshot-editor.css');

function editorMarkup(source = wire) {
  const from = source.indexOf('  const rail='), to = source.indexOf('</section>`;', from);
  assert.ok(from > 0 && to > from, 'ui/wire/screenshot.js still builds its markup from rail() to MARKUP');
  return vm.runInNewContext(`${source.slice(from, to + '</section>`;'.length)}\nMARKUP`, { ico: name => `<svg class="i" data-icon="${name}"></svg>` });
}
const MARKUP = editorMarkup();

// What is on screen: the tags that are not under a [hidden] element or inside a closed <details> (its summary shows).
// `show` lists ids to treat as shown, `hide` ids to treat as hidden, as the editor does when an image opens.
function onScreen(markup, { show = [], hide = [] } = {}) {
  const out = [], stack = [];
  let last = 0;
  for (const m of markup.matchAll(/<(\/)?([a-zA-Z0-9]+)\b([^>]*)>/g)) {
    const text = markup.slice(last, m.index); last = m.index + m[0].length;
    for (const open of stack) open.text += text;
    const [, closing, tag, attrs] = m;
    if (closing) { const open = stack.pop(); assert.equal(open.tag, tag, `the markup nests properly at </${tag}>`); if (!open.off) out.push(open); continue; }
    const id = /\bid="([^"]+)"/.exec(attrs)?.[1] ?? '';
    const parent = stack.at(-1);
    const hidden = hide.includes(id) || (/(^|\s)hidden(\s|$)/.test(attrs) && !show.includes(id));
    const inClosedMenu = parent?.tag === 'details' && tag !== 'summary';
    const node = { tag, attrs, id, text: '', off: Boolean(parent?.off) || hidden || inClosedMenu };
    if (tag === 'input' || /\/\s*$/.test(attrs)) { if (!node.off) out.push(node); continue; }
    stack.push(node);
  }
  assert.equal(stack.length, 0, 'every tag is closed');
  return out;
}
// AGENTS.md "Button Limit": a button counts when it has the btn class and is not a text link, a rail tool, a
// segmented toggle or a tab.
const classes = n => (/\bclass="([^"]*)"/.exec(n.attrs)?.[1] ?? '').split(/\s+/);
const counted = nodes => nodes.filter(n => ['button', 'summary', 'a'].includes(n.tag) && classes(n).includes('btn')
  && !classes(n).includes('link') && !classes(n).includes('screenshot-tool') && !/role="tab"|aria-pressed=/.test(n.attrs));
const between = (start, end) => {
  const a = MARKUP.indexOf(start), b = MARKUP.indexOf(end, a + start.length);
  assert.ok(a >= 0 && b > a, `${start} … ${end}`);
  return MARKUP.slice(a, b + end.length);
};
const LOADED = { show: ['screenshot-editor-shell', 'screenshot-filebar', 'screenshot-toolbar', 'screenshot-action-dock', 'screenshot-canvas'], hide: ['screenshot-source-actions'] };
const tag = id => new RegExp(`<[^>]*\\bid="${id}"[^>]*>`).exec(MARKUP)?.[0] ?? '';

test('the editor is a catalogue tool and its page has the paste, preview, edit, undo and export controls', () => {
  for (const id of [
    'tab-screenshot', 'screenshot-select-button', 'screenshot-paste-button', 'screenshot-file-input',
    'screenshot-canvas', 'screenshot-undo-button', 'screenshot-redo-button', 'screenshot-tool-freehand',
    'screenshot-tool-arrow', 'screenshot-tool-crop', 'screenshot-tool-blur', 'screenshot-tool-mask',
    'screenshot-tool-pixelate', 'screenshot-tool-eraser', 'screenshot-tool-highlight', 'screenshot-tool-text',
    'screenshot-tool-circle', 'screenshot-tool-rectangle', 'screenshot-rotate', 'screenshot-rotate-left',
    'screenshot-zoom-level', 'screenshot-fit-view',
    'screenshot-save-group', 'screenshot-save-menu', 'screenshot-export-button', 'screenshot-copy-button', 'screenshot-clear-button',
    'screenshot-status',
  ]) assert.ok(MARKUP.includes(`id="${id}"`), `${id} exists`);
  assert.ok(!MARKUP.includes('id="screenshot-zoom-in"') && !MARKUP.includes('id="screenshot-zoom-out"'), 'there are no zoom buttons: the readout and the keys do it');
  assert.match(MARKUP, /<canvas id="screenshot-canvas" aria-label="Screenshot editing canvas" tabindex="0"/);
  assert.match(tag('screenshot-paste-button'), /^<a href="#" id="screenshot-paste-button" class="link">$/);
  assert.match(MARKUP, />Paste from clipboard ⌘V<\/a>/);
  assert.match(tag('screenshot-file-input'), /type="file" accept="image\/png,image\/jpeg,image\/webp,image\/tiff,\.png,\.jpg,\.jpeg,\.webp,\.tif,\.tiff"/);
  const tool = JSON.parse(read('ui/tools.json')).find(t => t.id === 'screenshot_editor');
  assert.ok(tool, 'the catalogue lists the editor');
  assert.match(read('ui/specs/specs-img.js'), /id: "screenshot_editor",[\s\S]{0,2000}?custom: "screenshot-editor"/);
  assert.match(wire, /BESPOKE\['screenshot-editor'\]=/, 'and its page is this file');
});

const MADE_BY_THE_EDITOR = ['screenshot-frame-backdrop', 'screenshot-shortcut', 'screenshot-subject-overlay', 'screenshot-text-overlay'];
test('every element the 1.0.190 editor code looks up by id is in the new markup', () => {
  const legacy = read('legacy/index.html');
  const page = legacy.slice(legacy.indexOf('/* SCREENSHOT EDITOR CLIENT START */'), legacy.indexOf('let currentExtractedData = null;'));
  const code = [page, ...SCREENSHOT_MODULES.map(name => read(`assets/${name}`))].join('\n');
  // The page code asks the document; the modules ask through their own one-line helpers.
  const wanted = [...new Set([...code.matchAll(/\b(?:getElementById|element|byId|setValue|onStrip|setStripHidden|markSwatches)\(\s*['"](screenshot-[a-z0-9-]+)['"]/g)].map(m => m[1]))];
  assert.ok(wanted.length > 60, `the editor looks up ${wanted.length} ids`);
  const have = new Set([...MARKUP.matchAll(/\bid="([^"]+)"/g)].map(m => m[1]));
  // The shortcut picker moved to Settings › Screenshots (the build turns bindScreenshotShortcut off); the rest are
  // layers the modules make themselves and put in the stage.
  assert.deepEqual(wanted.filter(id => !have.has(id)).sort(), MADE_BY_THE_EDITOR);
  assert.match(read('scripts/build-app-ui.mjs'), /bindScreenshotShortcut=async\(\)=>\{\};/);
  for (const id of MADE_BY_THE_EDITOR.filter(id => id !== 'screenshot-shortcut')) assert.match(code, new RegExp(`\\.id = '${id}';`), `${id} is made by the editor`);
});

test('the empty editor shows Capture and Choose image in the drop zone, Paste as a link, and no rail, strip or canvas', () => {
  const empty = onScreen(MARKUP);
  assert.deepEqual(counted(empty).map(n => [n.id, n.text.trim()]),
    [['screenshot-capture-button', 'Capture part of the screen'], ['screenshot-select-button', 'Choose image…']], 'two buttons, under the limit of three');
  const zone = between('<div class="drop" data-drop>', '<input id="screenshot-file-input"');
  for (const id of ['screenshot-select-button', 'screenshot-capture-button', 'screenshot-paste-button']) assert.ok(zone.includes(`id="${id}"`), `${id} is in the drop zone`);
  assert.ok(empty.some(n => n.id === 'screenshot-paste-button' && n.tag === 'a' && /class="link"/.test(n.attrs)), 'Paste from clipboard is a text link');
  for (const id of ['screenshot-toolbar', 'screenshot-options-bar', 'screenshot-canvas', 'screenshot-action-dock', 'screenshot-copy-button']) {
    assert.ok(MARKUP.includes(`id="${id}"`) && !empty.some(n => n.id === id), `${id} is not shown before an image is open`);
  }
});

test('the loaded editor shows Copy and Save in its bar; crop, subject and Copy text actions start hidden with one button each', () => {
  const loaded = onScreen(MARKUP, LOADED);
  assert.deepEqual(counted(loaded).map(n => [n.id, n.text.trim()]), [['screenshot-copy-button', 'Copy'], ['screenshot-export-button', 'Save']]);
  for (const [group, id, label] of [['screenshot-crop-actions', 'screenshot-crop-apply', 'Apply crop'], ['screenshot-subject-actions', 'screenshot-rbg-apply', 'Remove background'],
    ['screenshot-text-actions', 'screenshot-copy-text-button', 'Copy text']]) {
    assert.match(tag(group), /\shidden>$/, `${group} starts hidden`);
    const shown = counted(onScreen(MARKUP, { ...LOADED, show: [...LOADED.show, group] })).filter(n => !['screenshot-copy-button', 'screenshot-export-button'].includes(n.id));
    assert.deepEqual(shown.map(n => [n.id, n.text.trim()]), [[id, label]], `${label} is the one button ${group} adds`);
  }
  assert.match(tag('screenshot-crop-cancel'), /class="link"/, 'Cancel crop is a link');
  assert.match(tag('screenshot-rbg-cancel'), /class="link"/, 'Cancel is a link');
  const topRow = between('<div id="screenshot-filebar"', '<div id="screenshot-workspace"');
  assert.equal(counted(onScreen(topRow.slice(0, topRow.lastIndexOf('<div id="screenshot-workspace"')), LOADED)).length, 0, 'the top row holds links and icon buttons only');
  assert.doesNotMatch(MARKUP, /screenshot-more-menu|ok-screenshot-more/, 'there is no More menu');
  assert.doesNotMatch(topRow, /id="screenshot-select-button"/, 'Choose image is not in the editor');
});

test('Save and its format caret are one button, and the Save menu offers the four formats with PNG chosen', () => {
  const group = between('<div id="screenshot-save-group"', '</details>');
  const caret = /<summary\b([^>]*)>/.exec(group)?.[1] ?? '';
  assert.ok(caret.length > 0, 'the caret is a summary');
  assert.doesNotMatch(caret, /(?<![\w-])btn(?![\w-])/, 'the caret is not a button of its own');
  assert.equal(counted(onScreen(`${group}</div>`)).length, 1, 'Save plus its caret count as one button');
  const popup = group.slice(group.indexOf('role="menu"'));
  for (const format of ['png', 'png-optimized', 'jpeg', 'webp']) {
    assert.match(popup, new RegExp(`<button\\b[^>]*role="menuitemradio"[^>]*data-save-format="${format}"`), `the Save menu offers ${format}`);
  }
  assert.equal([...popup.matchAll(/data-save-format="/g)].length, 4, 'exactly four formats');
  assert.match(popup, /aria-checked="true"[^>]*data-save-format="png"/, 'PNG lossless is the default');
  assert.match(group, /<span id="screenshot-save-format-label">PNG<\/span>/);
  assert.doesNotMatch(between('<footer id="screenshot-action-dock"', '</footer>'), /<select\b/, 'no format select in the bar');
});

test('the image menu holds replace, rotate both ways and clear, and the top row holds undo, redo, zoom and fit', () => {
  const menu = between('<details id="screenshot-image-menu"', '</details>');
  for (const id of ['screenshot-replace-image-button', 'screenshot-rotate', 'screenshot-rotate-left', 'screenshot-clear-button']) {
    assert.ok(menu.includes(`id="${id}"`), `${id} is in the image menu`);
  }
  assert.match(menu, />Rotate 90° right</);
  assert.match(menu, />Rotate 90° left</);
  assert.match(menu, />Clear image</);
  const topRow = between('<div id="screenshot-filebar"', '<div id="screenshot-workspace"');
  for (const id of ['screenshot-undo-button', 'screenshot-redo-button', 'screenshot-zoom-level', 'screenshot-fit-view']) {
    assert.ok(topRow.includes(`id="${id}"`), `${id} is in the top row`);
  }
});

test('the shell, the rail, the file bar and the bar start hidden by attribute, and the stylesheet honours it', () => {
  for (const id of ['screenshot-editor-shell', 'screenshot-toolbar', 'screenshot-filebar', 'screenshot-action-dock']) assert.match(tag(id), /\shidden>$/, `${id} starts hidden`);
  assert.ok(tag('screenshot-options-bar').length > 0 && !/\shidden/.test(tag('screenshot-options-bar')), 'the strip shows with its shell');
  assert.match(css, /#tab-screenshot \[hidden\]\{display:none!important\}/);
  assert.match(css, /\.sehead #screenshot-file-name\{[^}]*text-overflow:ellipsis/, 'a long image name is cut with an ellipsis');
  assert.match(css, /\.se-stage\{[^}]*flex:1;min-height:0/, 'the stage fills the remaining height');
});

test('the editor has no More menu, Pan tool, Delete selected button, annotation list or shortcut picker', () => {
  for (const id of ['screenshot-tool-pan', 'screenshot-delete-button', 'screenshot-object-list', 'screenshot-more-menu', 'screenshot-media-toolkit-button',
    'screenshot-empty-state', 'screenshot-shortcut']) {
    assert.doesNotMatch(MARKUP, new RegExp(`\\bid="${id}"`), `${id} is gone`);
  }
});

test('every control in the rail, the top row and the strip says what it is on hover', () => {
  const rail = between('<nav id="screenshot-toolbar"', '</nav>');
  const top = between('<div id="screenshot-filebar"', '<div id="screenshot-workspace"');
  const strip = between('<div id="screenshot-options-bar"', '<section class="wsurface"');
  const controls = [...`${rail}${top}${strip}`.matchAll(/<(button|summary|select|input)\b([^>]*)>/gi)];
  assert.ok(controls.length >= 60, `${controls.length} controls are covered`);
  for (const [, name, attributes] of controls) {
    // A colour input is a hidden picker inside a titled swatch label.
    if (name === 'input' && /type="color"/.test(attributes)) continue;
    assert.match(attributes, /\btitle="[^"]+"/, `${name} ${attributes.slice(0, 60)} has a tooltip`);
  }
  const pickers = [...strip.matchAll(/<input[^>]*type="color"/g)].length;
  assert.equal(pickers, 5);
  assert.equal([...strip.matchAll(/<label class="ok-swatch ok-swatch--custom" title="[^"]+">/g)].length, pickers, 'each colour picker has a titled swatch label');
  for (const [key, label] of [['V', 'Select'], ['P', 'Pen'], ['A', 'Arrow'], ['H', 'Highlight'], ['T', 'Text'], ['E', 'Eraser'], ['C', 'Crop'], ['B', 'Blur'], ['M', 'Mask'], ['X', 'Pixelate'], ['F', 'Frame']]) {
    assert.match(rail, new RegExp(`aria-label="${label}" aria-pressed="false" title="${label} · ${key}" data-k="${key}"`), `${label} names its key`);
  }
  assert.match(read('ui/proto/parity-overlays.css'), /\.sepop\{[^}]*background:var\(--popup\)/, 'the menus sit on the opaque popup surface');
});

test('the options strip has a slot for every control in the editor STRIP table, and blur has no strength slider', () => {
  const context = { console, TextEncoder, document: { getElementById: () => ({ style: {}, addEventListener() {} }), querySelectorAll: () => [], createElement: () => ({}) },
    officekitScreenshot: { width: 0, height: 0, operations: [], undo: [], redo: [], tool: 'select', bitmap: null } };
  vm.runInNewContext(read('assets/officekit-screenshot.js'), context);
  const strip = between('<div id="screenshot-options-bar"', '<section class="wsurface"');
  assert.ok(context.officekitScreenshotStripControls.length >= 10);
  for (const control of context.officekitScreenshotStripControls) assert.ok(strip.includes(`id="screenshot-strip-${control}"`), `the strip has a ${control} slot`);
  assert.doesNotMatch(MARKUP, /id="screenshot-blur-radius"|id="screenshot-blur-value"|>Blur strength/, 'there is no blur range');
  assert.doesNotMatch(MARKUP, /screenshot-(mask|outer)-color|screenshot-(stroke|outer)-width/, 'no Main, Outer or number boxes');
  assert.match(strip, /data-width-preset="S"[\s\S]*data-width-preset="XL"/, 'Width has S M L XL presets');
  assert.match(strip, /id="screenshot-delete-link"[^>]*>Delete</, 'Delete is a link in the strip');
  assert.match(strip, /id="screenshot-position-link"[^>]*>Position…</, 'Position… is a link in the strip');
});

test('the rail has Frame after Remove background and the five stamps; the strip has the frame and stamp size controls', () => {
  const rail = between('<nav id="screenshot-toolbar"', '</nav>');
  assert.ok(rail.indexOf('id="screenshot-tool-frame"') > rail.indexOf('id="screenshot-tool-remove-bg"'), 'Frame comes after Remove background');
  assert.match(rail, /id="screenshot-tool-frame" data-screenshot-tool="frame" aria-label="Frame"[^>]*title="Frame · F"/);
  assert.ok(rail.indexOf('id="screenshot-tool-copy-text"') > rail.indexOf('id="screenshot-tool-frame"'), 'Copy text is the last rail tool');
  for (const name of ['Check', 'Question', 'X', 'Alert', 'Heart']) assert.match(rail, new RegExp(`data-stamp="${name.toLowerCase()}" title="${name} stamp"`), name);
  assert.doesNotMatch(rail, /callout"/, 'the picker does not call them callouts');
  const strip = between('<div id="screenshot-options-bar"', '<section class="wsurface"');
  assert.match(strip, /id="screenshot-strip-stampsize"[^>]*hidden/);
  for (const size of ['S', 'M', 'L']) assert.match(strip, new RegExp(`data-stamp-size="${size}"`));
  assert.match(strip, /id="screenshot-strip-frame"[^>]*hidden/);
  assert.match(strip, /id="screenshot-frame-swatches" class="ok-swatches[^"]*" role="radiogroup" aria-label="Frame backdrop"/);
  for (const value of ['S', 'M', 'L']) assert.match(strip, new RegExp(`data-frame-padding="${value}"`));
  for (const value of ['0', '12', '24']) assert.match(strip, new RegExp(`data-frame-corners="${value}"`));
  assert.match(strip, /id="screenshot-frame-shadow" type="checkbox" role="switch"[^>]*checked/);
  const sheet = between('<dialog id="screenshot-shortcuts"', '</dialog>');
  assert.match(sheet, /<span class="kc">F<\/span><\/dt><dd>[^<]*Frame<\/dd>/);
  assert.match(sheet, /Click to place a stamp/);
});

test('the bar still shows only Copy and Save with a frame on: the Frame tool adds no button', () => {
  const dock = between('<footer id="screenshot-action-dock"', '</footer>');
  assert.doesNotMatch(dock, /frame/i);
  assert.deepEqual(counted(onScreen(dock, LOADED)).map(n => n.text.trim()), ['Copy', 'Save']);
});

test('the Crop strip leads with the Auto chip, and the shortcut sheet lists Shift+C', () => {
  const strip = between('id="screenshot-strip-crop"', 'id="screenshot-strip-background"');
  const auto = strip.indexOf('id="screenshot-crop-auto"');
  assert.ok(auto > 0 && auto < strip.indexOf('>Ratio</span>'), 'Auto comes before Ratio');
  assert.match(strip, /<button type="button" id="screenshot-crop-auto" class="screenshot-seg" data-crop-auto aria-pressed="false" title="Auto · find the content's edges · ⇧C">Auto<\/button>/);
  assert.match(MARKUP, /<dt><span class="kc">⇧<\/span><span class="kc">C<\/span><\/dt><dd>Auto crop · find the content's edges, then Enter applies<\/dd>/);
});

test('the Crop strip has Panel beside Auto with its hint, and the shortcut sheet lists Shift+P', () => {
  const strip = between('id="screenshot-strip-crop"', 'id="screenshot-strip-background"');
  assert.match(strip, /data-crop-auto[^>]*>Auto<\/button><button type="button" id="screenshot-crop-panel" class="screenshot-seg" data-crop-panel aria-pressed="false" title="Panel · click a card, dialog or window to crop to it · ⇧P">Panel<\/button>/);
  assert.match(strip, /<span id="screenshot-crop-panel-hint" class="faint" hidden>Click a card or window to crop to it<\/span>/);
  assert.match(MARKUP, /<dt><span class="kc">⇧<\/span><span class="kc">P<\/span><\/dt><dd>Crop to a panel · click a card, dialog or window, then Enter applies<\/dd>/);
});

test('the preview surface is drawn from colours that exist in light and in dark', () => {
  const surface = /\.wsurface\{([^}]*)\}/.exec(css)?.[1] ?? '';
  const used = [...surface.matchAll(/var\((--[a-z0-9-]+)\)/g)].map(m => m[1]);
  assert.deepEqual(used, ['--raised', '--card']);
  const base = read('ui/proto/base.css');
  const block = head => { const at = base.indexOf(`\n${head}\n`); assert.ok(at >= 0, head); return base.slice(at, base.indexOf('\n}', at)); };
  for (const token of used) {
    assert.match(block(':root{'), new RegExp(`${token}:`), `${token} in light`);
    assert.match(block('[data-theme=dark]{'), new RegExp(`${token}:`), `${token} in dark`);
  }
  assert.match(css, /#screenshot-canvas\{[^}]*box-shadow:/, 'the image has a shadow, so a white screenshot shows its edge');
});

test('the Save format menu opens upward on the opaque popup surface and never wraps a label', () => {
  assert.match(tag('screenshot-save-menu'), /class="se-menu"/);
  assert.match(between('<details id="screenshot-save-menu"', '</details>'), /<div class="sepop se-list se-up" role="menu" aria-label="Save format">/);
  assert.match(css, /\.se-up\{[^}]*bottom:calc\(100% \+ 8px\)/);
  assert.match(css, /\.se-up\{[^}]*top:auto!important/);
  assert.match(css, /\.se-list\{[^}]*min-width:200px/);
  assert.match(css, /\.se-list button,[^{]*\{[^}]*white-space:nowrap/);
  assert.match(read('ui/proto/parity-overlays.css'), /\.sepop\{[^}]*background:var\(--popup\)/);
  assert.doesNotMatch(css, /#screenshot-export-format/, 'no styles for the old format select');
});
