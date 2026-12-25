import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';
import vm from 'node:vm';
import { svgCodeSource, svgRasterizerSource } from '../scripts/build-app-ui.mjs';

// Convert a picture, laid out for one SVG (owner approval 2026-12-25, mock images-convert-svg; ledger
// docs/parity/test-migration/node-pdf-files-data.md, Gap 4). 1.0.190's rasteriser is carried over whole and runs here
// on a stand-in tree: the browser half (a real parser, a real canvas, the packaged policy) is ui-tests/convert-svg.spec.mjs.
const read = f => fs.readFileSync(new URL(`../${f}`, import.meta.url), 'utf8');
const legacy = read('legacy/index.html');
const window = {};
vm.runInNewContext(read('ui/data/images.js'), { window, Object, Number, String, Array, Date, JSON, RegExp, Map, Set, Math, Error });
const I = window.OfficeKitImages;
const plain = x => JSON.parse(JSON.stringify(x));

/* ── a small tree with the parts of the DOM the rasteriser and the second pass use ── */
class Node {
  constructor(type) { this.nodeType = type; this.parent = null; }
  remove() { if (this.parent) { this.parent.childNodes = this.parent.childNodes.filter(x => x !== this); this.parent = null; } }
}
class El extends Node {
  constructor(name, attrs = {}, kids = [], ns) { super(1); this.localName = name; this.namespaceURI = ns; this.attrs = new Map(Object.entries(attrs)); this.childNodes = []; kids.forEach(k => this.append(k)); }
  append(k) { const node = typeof k === 'string' ? Object.assign(new Node(3), { text: k }) : k; node.parent = this; this.childNodes.push(node); return this; }
  get children() { return this.childNodes.filter(n => n.nodeType === 1); }
  get attributes() { return [...this.attrs].map(([name, value]) => ({ name, value })); }
  getAttribute(n) { return this.attrs.has(n) ? this.attrs.get(n) : null; }
  setAttribute(n, v) { this.attrs.set(n, String(v)); }
  removeAttribute(n) { this.attrs.delete(n); }
  querySelectorAll(sel) { assert.equal(sel, '*'); const out = []; const walk = e => e.children.forEach(c => { out.push(c); walk(c); }); walk(this); return out; }
}
const el = (name, attrs, ...kids) => new El(name, attrs, kids);
const comment = () => new Node(8), instruction = () => new Node(7);
const write = node => (node.nodeType === 3 ? node.text : node.nodeType !== 1 ? '<!--?-->' : `<${node.localName}${node.attributes.map(a => ` ${a.name}="${a.value}"`).join('')}>${node.childNodes.map(write).join('')}</${node.localName}>`);

// The shipped block (the cut and what is put around it), run on a page that has only what it asks for.
function page() {
  const docs = new Map(), drawn = [], revoked = [], canvases = [];
  const context = {
    OfficeKitImages: I, Blob, File, Number, Math, String, Set, Promise, Error, Object,
    DOMParser: class { parseFromString(text, type) { assert.equal(type, 'image/svg+xml'); const root = docs.get(text); return { documentElement: root || null, querySelector: () => (root ? null : {}), querySelectorAll: s => root.querySelectorAll(s) }; } },
    XMLSerializer: class { serializeToString(root) { return write(root); } },
    URL: { createObjectURL: blob => { drawn.push(blob); return `blob:${drawn.length}`; }, revokeObjectURL: u => revoked.push(u) },
    Image: class { set src(v) { this.url = v; } async decode() { if (context.failDecode) throw new Error('The source image cannot be decoded.'); } },
    document: { createElement: tag => { assert.equal(tag, 'canvas'); const c = { getContext: () => ({ drawImage: (...a) => { c.drew = a.slice(1); } }), toBlob: (cb, type) => cb(new Blob(['png'], { type })) }; canvases.push(c); return c; } },
  };
  context.globalThis = context;
  vm.createContext(context);
  vm.runInContext(`${svgCodeSource(legacy)}\nglobalThis.code=OfficeKitSvgCode;`, context);
  let n = 0;
  const file = (root, { name = 'logo.svg', size = 1200 } = {}) => { const key = `doc-${n += 1}`; if (root) docs.set(key, root); return { name, size, lastModified: 5, text: async () => key }; };
  const rasterize = async (root, opts) => { const png = await context.code.rasterize(file(root, opts)); return { png, markup: await drawn.at(-1).text(), type: drawn.at(-1).type, canvas: canvases.at(-1) }; };
  return { context, rasterize, drawn, revoked };
}
const svg = (attrs, ...kids) => el('svg', { width: '32', height: '24', ...attrs }, ...kids);

test('the 1.0.190 rasteriser is carried over whole, and the build stops by name when it changes', () => {
  const cut = svgRasterizerSource(legacy);
  const at = legacy.indexOf('async function officekitRasterizeSvg(file) {');
  assert.equal(cut, legacy.slice(at, at + cut.length));
  assert.match(cut, /\} finally \{ URL\.revokeObjectURL\(svgUrl\); \}\n {8}\}$/);
  assert.ok(svgCodeSource(legacy).includes(cut));
  const named = /build-app-ui: the 1\.0\.190 SVG rasteriser could not be cut out of legacy\/index\.html/;
  // One more element allowed, a larger file, a larger picture, or the function gone: each stops the build.
  assert.throws(() => svgRasterizerSource(legacy.replace("new Set(['svg','g','path'", "new Set(['svg','script','g','path'")), named);
  assert.throws(() => svgRasterizerSource(legacy.replace('file.size > 10 * 1024 * 1024', 'file.size > 64 * 1024 * 1024')), named);
  assert.throws(() => svgRasterizerSource(legacy.replace('width * height > 40000000', 'width * height > 400000000')), named);
  assert.throws(() => svgRasterizerSource(legacy.replace('async function officekitRasterizeSvg(file)', 'async function officekitDrawSvg(file)')), named);
  assert.throws(() => svgRasterizerSource(''), named);
});

test('the allow-list has drawing elements only, and no attribute that runs or loads', () => {
  const cut = svgRasterizerSource(legacy);
  const list = name => plain(vm.runInNewContext(`[...${new RegExp(`const ${name} = (new Set\\(\\[[^\\]]*\\]\\))`).exec(cut)[1]}]`));
  const elements = list('allowedElements'), attributes = list('allowedAttributes');
  assert.deepEqual(elements, ['svg', 'g', 'path', 'rect', 'circle', 'ellipse', 'line', 'polyline', 'polygon', 'defs', 'linearGradient', 'radialGradient', 'stop', 'clipPath', 'mask', 'pattern', 'symbol', 'use', 'text', 'tspan', 'title', 'desc']);
  for (const name of ['script', 'foreignObject', 'image', 'style', 'a', 'iframe', 'animate', 'set', 'animateTransform', 'feImage', 'filter', 'font-face', 'switch', 'video', 'audio']) assert.ok(!elements.includes(name), name);
  for (const name of ['style', 'class', 'xlink:href', 'src', 'filter', 'onload', 'onclick', 'xml:base', 'font', 'cursor', 'marker-start', 'requiredExtensions', 'systemLanguage']) assert.ok(!attributes.includes(name), name);
  assert.ok(!attributes.some(name => /^on/i.test(name)));
  assert.deepEqual(JSON.parse(JSON.stringify(I.SVG_LIMITS)), { bytes: 10 * 1024 * 1024, edge: 8192, pixels: 40000000 });
  assert.ok(cut.includes('file.size > 10 * 1024 * 1024') && cut.includes('width > 8192 || height > 8192 || width * height > 40000000'));
});

test('a plain SVG is drawn from a blob at the size it gives, and the PNG takes its name', async () => {
  const p = page();
  const { png, markup, type, canvas } = await p.rasterize(svg({ viewBox: '0 0 32 24' }, el('rect', { width: '32', height: '24', fill: '#ef4444' }), el('circle', { cx: '16', cy: '12', r: '7', fill: 'url(#g)' })), { name: 'Team Logo.SVG' });
  assert.equal(type, 'image/svg+xml');
  assert.equal(markup, '<svg width="32" height="24" viewBox="0 0 32 24" xmlns="http://www.w3.org/2000/svg"><rect width="32" height="24" fill="#ef4444"></rect><circle cx="16" cy="12" r="7" fill="url(#g)"></circle></svg>');
  assert.equal(png.name, 'Team Logo.png');
  assert.equal(png.type, 'image/png');
  assert.deepEqual(canvas.drew, [0, 0, 32, 24]);
  assert.deepEqual([canvas.width, canvas.height], [32, 24]);
  assert.deepEqual(p.revoked, ['blob:1']); // the blob address is let go once drawn
});

test('scripts, handlers, embedded pages, pictures and styles never reach the drawing', async () => {
  const p = page();
  const hostile = svg({ onload: 'window.pwned=1', style: 'background:url(http://evil.test/a)', 'xmlns:xlink': 'http://www.w3.org/1999/xlink' },
    el('script', {}, 'window.pwned=1'),
    el('script', { href: 'http://evil.test/x.js' }),
    el('foreignObject', { width: '10', height: '10' }, el('body', {}, el('img', { src: 'http://evil.test/p.png', onerror: 'window.pwned=1' }))),
    el('image', { href: 'http://evil.test/p.png' }),
    el('image', { 'xlink:href': 'data:image/svg+xml;base64,AAAA' }),
    el('style', {}, '@import url(http://evil.test/a.css); rect{fill:url(http://evil.test/f)}'),
    el('a', { href: 'javascript:alert(1)' }, el('rect', { width: '4', height: '4' })),
    el('animate', { attributeName: 'href', to: 'javascript:alert(1)' }),
    el('set', { attributeName: 'onload', to: 'alert(1)' }),
    el('iframe', { src: 'http://evil.test/' }),
    el('use', { href: 'http://evil.test/s.svg#a' }),
    el('use', { 'xlink:href': 'http://evil.test/s.svg#a' }),
    el('use', { href: '#ok' }),
    el('rect', { id: 'ok', width: '4', height: '4', fill: 'url(http://evil.test/paint.svg#p)', stroke: 'URL( "http://evil.test/s" )', mask: 'url(#m)', onclick: 'window.pwned=1', class: 'x', filter: 'url(#f)' }),
    el('text', { x: '1', y: '9', 'font-family': 'Helvetica' }, 'Hello <b>'));
  const { markup } = await p.rasterize(hostile);
  // A <use> that pointed outside the file stays as an element with nothing to draw (1.0.190 removed the address, not the element).
  assert.equal(markup, '<svg width="32" height="24" xmlns="http://www.w3.org/2000/svg"><use></use><use></use><use href="#ok"></use><rect id="ok" width="4" height="4" mask="url(#m)"></rect><text x="1" y="9" font-family="Helvetica">Hello <b></text></svg>');
  for (const word of ['script', 'pwned', 'evil.test', 'foreignObject', 'onload', 'onclick', 'style', 'import', 'javascript', 'data:', 'xlink', 'image', 'iframe', 'animate']) assert.ok(!markup.includes(word), word);
});

test('the second pass removes what a different spelling would slip past, and never adds', async () => {
  const p = page();
  const xhtml = 'http://www.w3.org/1999/xhtml';
  const tricky = svg({},
    comment(), instruction(),
    el('rect', { id: 'a', width: '4', height: '4', fill: 'u\\72l(http://evil.test/p)', stroke: 'image-set("http://evil.test/s" 1x)', opacity: 'expression(alert(1))' }),
    el('rect', { id: 'b', width: '4', height: '4', fill: 'src(http://evil.test/p)', 'font-family': '@import "http://evil.test/f.css"', 'clip-path': 'url(#c)' }),
    el('text', { 'font-family': 'https://evil.test/font', 'letter-spacing': '//evil.test/x' }, 'ok'),
    new El('title', {}, ['html title'], xhtml),
    el('g', { fill: 'URL(#grad)', transform: 'translate(1,2) scale(2)' }, el('path', { d: 'M0 0L4 4', stroke: '#000', 'stroke-width': '1.5' })));
  const { markup } = await p.rasterize(tricky);
  assert.equal(markup, '<svg width="32" height="24" xmlns="http://www.w3.org/2000/svg"><rect id="a" width="4" height="4"></rect><rect id="b" width="4" height="4" clip-path="url(#c)"></rect><text>ok</text><g fill="URL(#grad)" transform="translate(1,2) scale(2)"><path d="M0 0L4 4" stroke="#000" stroke-width="1.5"></path></g></svg>');
  // Run on its own it only removes: a clean tree comes back as it went in.
  const clean = svg({ viewBox: '0 0 32 24', xmlns: 'http://www.w3.org/2000/svg' }, el('g', { id: 'layer:1', fill: 'url(#g)' }, el('circle', { cx: '5', cy: '5', r: '2' })));
  const before = write(clean);
  assert.equal(write(I.svgHarden(clean)), before);
});

test('a file that is too big, has no size, is too large a picture, or is not an SVG is refused before anything is drawn', async () => {
  const p = page();
  const refused = async (root, opts, message) => { await assert.rejects(p.rasterize(root, opts), { message }); };
  const size = 'SVG files must be smaller than 10 MiB.', dims = 'SVG dimensions must be available and no larger than 40 megapixels.', invalid = 'This SVG file is invalid or could not be read.';
  await refused(svg({}), { size: 10 * 1024 * 1024 + 1 }, size);
  await refused(svg({}), { size: 0 }, size);
  await refused(svg({}), { size: 1.5 }, size);
  await refused(el('svg', {}), {}, dims); // no width, height or viewBox
  await refused(el('svg', { width: '100%', height: '100%' }), {}, dims);
  await refused(el('svg', { width: '8193', height: '10' }), {}, dims);
  await refused(el('svg', { width: '10', height: '8193' }), {}, dims);
  await refused(el('svg', { width: '8000', height: '5001' }), {}, dims); // 40,008,000 pixels
  await refused(el('svg', { viewBox: '0 0 1e9 1e9' }), {}, dims);
  await refused(el('html', { width: '10', height: '10' }), {}, invalid);
  await refused(null, {}, invalid); // the parser's error
  assert.equal(p.drawn.length, 0);
  // The largest that is allowed: 10 MiB exactly, 8192 on a side, 40 megapixels exactly.
  await p.rasterize(svg({}), { size: 10 * 1024 * 1024 });
  assert.deepEqual((await p.rasterize(el('svg', { width: '8192', height: '4882' }))).canvas.drew, [0, 0, 8192, 4882]);
  assert.deepEqual((await p.rasterize(el('svg', { width: '8000', height: '5000' }))).canvas.drew, [0, 0, 8000, 5000]);
  assert.deepEqual((await p.rasterize(el('svg', { viewBox: '0 0 63.2 40' }))).canvas.drew, [0, 0, 64, 40]);
});

test('a drawing that repeats itself without end is refused, and a loop draws nothing', async () => {
  const p = page();
  // Ten layers, each using the one below ten times: ten thousand million shapes from a hundred lines.
  const layers = [el('g', { id: 'l0' }, el('rect', { width: '1', height: '1' }))];
  for (let i = 1; i <= 10; i += 1) layers.push(el('g', { id: `l${i}` }, ...Array.from({ length: 10 }, () => el('use', { href: `#l${i - 1}` }))));
  await assert.rejects(p.rasterize(svg({}, el('defs', {}, ...layers), el('use', { href: '#l10' }))), { message: 'This SVG file is invalid or could not be read.' });
  // The same through patterns.
  const patterns = [el('pattern', { id: 'p0', width: '1', height: '1' }, el('rect', { width: '1', height: '1' }))];
  for (let i = 1; i <= 10; i += 1) patterns.push(el('pattern', { id: `p${i}`, width: '1', height: '1' }, ...Array.from({ length: 10 }, () => el('rect', { width: '1', height: '1', fill: `url(#p${i - 1})` }))));
  await assert.rejects(p.rasterize(svg({}, el('defs', {}, ...patterns), el('rect', { width: '9', height: '9', fill: 'url(#p10)' }))), { message: 'This SVG file is invalid or could not be read.' });
  assert.equal(p.drawn.length, 0);
  // An ordinary drawing with many uses, and one that points at itself, are drawn.
  const many = svg({}, el('defs', {}, el('circle', { id: 'dot', r: '1' })), ...Array.from({ length: 5000 }, (_, i) => el('use', { href: '#dot', x: String(i) })));
  await p.rasterize(many);
  await p.rasterize(svg({}, el('g', { id: 'loop' }, el('use', { href: '#loop' }))));
  assert.equal(p.drawn.length, 2);
  assert.equal(I.SVG_MAX_DRAWN, 200000);
});

test('a drawing the browser cannot decode is an error of its own, not a refusal of the file', async () => {
  const p = page();
  p.context.failDecode = true;
  await assert.rejects(p.rasterize(svg({})), e => I.svgRefusal(e.message, 'logo.svg') === null);
  assert.deepEqual(p.revoked, ['blob:1']);
});

test('seven formats in the approved order, PNG first chosen, and the button and the saved file take the format', () => {
  assert.deepEqual(plain(I.SVG_FORMATS.map(f => f[1])), ['JPEG', 'PNG', 'WebP', 'BMP', 'ICO', 'TIFF', 'PDF']);
  // The values are the ones 1.0.190 sent as target_format (legacy/index.html imageTargets).
  assert.deepEqual(plain(I.SVG_FORMATS.map(f => f[0])), plain(vm.runInNewContext(/const imageTargets = (\[[^\]]+\]);/.exec(legacy)[1])));
  assert.equal(I.SVG_DEFAULT, 'png');
  assert.equal(I.svgLabel('jpg'), 'JPEG');
  assert.equal(I.svgLabel('webp'), 'WebP');
  assert.equal(I.svgLabel('exe'), 'PNG');
  assert.equal(I.svgOutName('logo.svg', 'png'), 'logo.png');
  assert.equal(I.svgOutName('Team Logo.v2.SVG', 'jpg'), 'Team Logo.v2.jpg');
  assert.equal(I.svgOutName('logo.svg', 'tiff'), 'logo.tiff');
  assert.equal(I.svgOutName('.svg', 'pdf'), 'image.pdf');
  assert.equal(I.svgOutName('logo.svg', '../x'), 'logo.png');
  assert.equal(I.SVG_LEDE, 'Save an SVG drawing as a picture or a PDF. The SVG file is never changed.');
});

test('the white-fill note is for JPEG and BMP only', () => {
  assert.equal(I.svgWhiteNote('jpg'), 'A JPEG can’t have see-through areas, so they are filled with white. Save as PNG or WebP to keep them clear.');
  assert.equal(I.svgWhiteNote('bmp'), 'A BMP can’t have see-through areas, so they are filled with white. Save as PNG or WebP to keep them clear.');
  for (const format of ['png', 'webp', 'ico', 'tiff', 'pdf', '']) assert.equal(I.svgWhiteNote(format), '', format);
});

test('1.0.190\'s three refusals are said in the approved words, and anything else is not a refusal', () => {
  assert.deepEqual({ ...I.svgRefusal('This SVG file is invalid or could not be read.', 'logo.svg') }, { toast: 'This SVG file could not be read.', line: 'logo.svg could not be read as an SVG. Choose another file.' });
  assert.deepEqual({ ...I.svgRefusal('SVG files must be smaller than 10 MiB.', 'logo.svg') }, { toast: 'SVG files must be smaller than 10 MB.', line: 'SVG files must be smaller than 10 MB. Choose another file.' });
  assert.deepEqual({ ...I.svgRefusal('SVG dimensions must be available and no larger than 40 megapixels.', 'logo.svg') }, { toast: 'This SVG has no size, or is larger than 40 megapixels.', line: 'This SVG has no size, or is larger than 40 megapixels. Choose another file.' });
  for (const other of ['The source image cannot be decoded.', 'SVG could not be rendered as PNG.', '', undefined]) assert.equal(I.svgRefusal(other, 'logo.svg'), null);
});

test('one SVG is an SVG to convert; photos, several files or none are not', () => {
  assert.equal(I.svgOnly([{ name: 'logo.svg' }]), true);
  assert.equal(I.svgOnly([{ name: 'LOGO.SVG' }]), true);
  for (const files of [[], [{ name: 'a.svg' }, { name: 'b.svg' }], [{ name: 'photo.png' }], [{ name: 'logo.svg.png' }], [{ name: 'svg' }], [{}], [null], null]) assert.equal(I.svgOnly(files), false);
  // The photo batch still refuses an SVG: it is the SVG layout that takes it.
  assert.ok(I.acceptPhotos([{ name: 'logo.svg' }]).error);
});

test('a PNG says its own size', () => {
  const head = Uint8Array.from([137, 80, 78, 71, 13, 10, 26, 10, 0, 0, 0, 13, 73, 72, 68, 82, 0, 0, 2, 0, 0, 0, 1, 0]);
  assert.deepEqual(plain(I.pngSize(head)), [512, 256]);
  assert.equal(I.pngSize(head.slice(0, 20)), null);
  assert.equal(I.pngSize(Uint8Array.from({ length: 24 }, () => 1)), null);
});

test('the tile for an SVG still leads to Convert a picture, in the window and in the launcher', () => {
  assert.ok(read('ui/proto/core.js').includes("['Images',1,1,['svg'],[['image_converter','Convert SVG image','Convert SVG to a supported image format or PDF.']]]"));
  assert.match(read('assets/file-intake-catalogue.js'), /"extensions": \["svg"\],\s*"tools": \[\s*\["image_converter", "Convert SVG image", "Convert SVG to a supported image format or PDF\."\]/);
});

test('the page draws the PNG, never the file: the SVG\'s own text is not read or put into the window by the page code', () => {
  const wire = read('ui/wire/images.js');
  const at = wire.indexOf('Convert a picture, laid out for one SVG'), end = wire.indexOf('/* ── open, leaving');
  assert.ok(at > 0 && end > at);
  const block = wire.slice(at, end);
  assert.ok(block.includes('SV.rasterize('));
  for (const never of ['.text()', 'readAsText', 'readAsDataURL', 'DOMParser', 'insertAdjacentHTML', 'createObjectURL(f)', 'createObjectURL(file)', 'urlOf(', 'console.']) assert.ok(!block.includes(never), never);
  // The one address the page makes is for the PNG the rasteriser gave back.
  assert.deepEqual(block.match(/createObjectURL\([^)]*\)/g), ['createObjectURL(png)']);
});
