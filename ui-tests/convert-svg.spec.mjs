import { expect, test } from '@playwright/test';
import fs from 'node:fs/promises';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { buttonCount, noHorizontalOverflow, openApp, rec, serveCatalogue } from './catalogue-real.mjs';
import { policy, underCsp } from './csp-parity.mjs';
import { goTool } from './go-tool.mjs';
import { API, calls, noisy, pick, saved, select } from './images-parity-kit.mjs';

// Convert a picture, laid out for one SVG (owner approval 2026-12-25, mock images-convert-svg; the old page's version was
// legacy/ui-tests/image-conversion.spec.mjs "image converter rasterizes a local SVG…"). The shipped page, the real
// local API, a real file handed over as the packaged app hands one over, and the native bridge stubbed (a save is
// recorded in window.__calls). An SVG is untrusted: the hostile files below must be drawn without running anything
// and without one request leaving the page.
const UI = `http://127.0.0.1:${process.env.OFFICEKIT_UI_TEST_UI_PORT || '19874'}`;
const SIMPLE = path.resolve('tests/fixtures/image-converter/simple.svg'); // 32 × 24, a red sheet with a white disc
const LEDE = 'Save an SVG drawing as a picture or a PDF. The SVG file is never changed.';
const NOTE = 'Drawn on this Mac at the size the file gives. Anything the file links to from elsewhere is not loaded.';
const FORMATS = [
  ['JPEG', 'jpg', Buffer.from([0xff, 0xd8, 0xff])],
  ['PNG', 'png', Buffer.from([137, 80, 78, 71, 13, 10, 26, 10])],
  ['WebP', 'webp', Buffer.from('RIFF')],
  ['BMP', 'bmp', Buffer.from('BM')],
  ['ICO', 'ico', Buffer.from([0, 0, 1, 0])],
  ['TIFF', 'tiff', Buffer.from('II*\0')],
  ['PDF', 'pdf', Buffer.from('%PDF-')],
];

let dir, beacon, hits, outside, dialogs;
test.beforeAll(async () => {
  dir = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'officekit-convert-svg-'))); // the selection API takes real paths
  // Somewhere for a hostile file to call: any request that reaches it is a request that left the page.
  hits = [];
  beacon = http.createServer((req, res) => { hits.push(req.url); res.writeHead(200, { 'content-type': 'image/svg+xml', 'access-control-allow-origin': '*' }); res.end('<svg xmlns="http://www.w3.org/2000/svg" width="1" height="1"/>'); });
  await new Promise(done => beacon.listen(0, '127.0.0.1', done));
});
test.afterAll(async () => { await new Promise(done => beacon.close(done)); await fs.rm(dir, { recursive: true, force: true }); });
test.beforeEach(async ({ page }) => {
  hits.length = 0; outside = []; dialogs = [];
  page.on('request', r => { const u = r.url(); if (!u.startsWith(UI) && !u.startsWith(API) && !/^(blob|data|about):/.test(u)) outside.push(u); });
  page.on('dialog', d => { dialogs.push(d.message()); d.dismiss().catch(() => {}); });
});
const B = () => `http://127.0.0.1:${beacon.address().port}`;
const write = async (name, text) => { const file = path.join(dir, name); await fs.writeFile(file, text); return file; };
const SEE_THROUGH = '<svg xmlns="http://www.w3.org/2000/svg" width="64" height="48" viewBox="0 0 64 48"><circle cx="32" cy="24" r="16" fill="#2563eb"/></svg>';

// The native shell: an active licence, the picker answering the selection (or each of several in turn), saves recorded. Every SVG the page hands to
// an image is kept in window.__drawn (what was drawn is then read, not guessed).
async function native(page, selection) {
  await page.addInitScript(sel => {
    window.__calls = []; window.__drawn = []; window.__failDecode ||= 0;
    const make = URL.createObjectURL.bind(URL), svgs = new Set();
    URL.createObjectURL = blob => { const url = make(blob); if (blob && blob.type === 'image/svg+xml') { svgs.add(url); blob.text().then(t => window.__drawn.push(t)); } return url; };
    // window.__failDecode: how many of the next SVG drawings the browser fails to decode (no fault of the file).
    const decode = HTMLImageElement.prototype.decode;
    HTMLImageElement.prototype.decode = function () { if (svgs.has(this.src) && window.__failDecode > 0) { window.__failDecode -= 1; return Promise.reject(new DOMException('The source image cannot be decoded.', 'EncodingError')); } return decode.call(this); };
    window.__TAURI__ = { core: { invoke: async (cmd, args) => {
      window.__calls.push({ command: cmd, args: args ?? null });
      if (cmd === 'license_state') return 'active';
      if (cmd === 'license_status') return { device_slots_used: 1, device_slots_allowed: 3 };
      if (cmd === 'file_selection_open') { const id = sel.length > 1 ? sel.shift() : sel[0]; return id ? { id, displayNames: [], access: 'read' } : null; }
      if (cmd === 'file_intake_pending') { const q = window.__queue || []; window.__queue = []; return q; }
      if (cmd === 'result_save') return (window.__saveStates || []).shift() === 'cancelled' ? null : { state: 'saved', name: args.suggestedName };
      return null;
    } }, event: { listen: async (name, fn) => { (window.__listeners ||= {})[name] = fn; return () => {}; } } };
  }, [].concat(selection));
}
// Files dropped on the window, as the shell hands them over: queued, then announced.
const drop = (page, id, extra = {}) => page.evaluate(([id, extra]) => { window.__queue = [{ id, displayNames: [], access: 'read', intakeSource: 'drop', ...extra }]; window.__listeners['officekit-file-intake']({}); }, [id, extra]);
// A file is chosen in OfficeKit, the tool choice offers the tile, and the tile is pressed.
async function openSvg(page, request, file, { csp = false, header } = {}) {
  const seen = csp ? await underCsp(page, header) : null;
  await native(page, await select(request, [file]));
  await serveCatalogue(page);
  const problems = await openApp(page);
  await page.locator('#tray [data-act="choose"]').click();
  const tile = page.locator('#v-intake [data-ok-pick="image_converter"]');
  await expect(tile).toContainText('Convert SVG to a supported image format or PDF.');
  await tile.click();
  await expect(page.locator('#v-tool .fi-tools')).toBeVisible();
  return { problems, seen };
}
const ready = page => expect(page.locator('#b-act')).toBeEnabled();
const format = (page, label) => page.locator('#v-tool .seg[aria-label="Save as"] button', { hasText: new RegExp(`^${label}$`) });
const convert = async (page, n) => { await page.locator('#b-act').click(); await expect.poll(async () => (await saved(page)).length).toBe(n); return (await saved(page)).at(-1); };
// One pixel of a saved picture, read back in the browser: [r, g, b, a, width, height].
const pixel = (page, bytes, mime, x, y) => page.evaluate(async ([b64, mime, x, y]) => {
  const bin = atob(b64), u = new Uint8Array(bin.length); for (let i = 0; i < bin.length; i += 1) u[i] = bin.charCodeAt(i);
  const bmp = await createImageBitmap(new Blob([u], { type: mime })), c = document.createElement('canvas'); c.width = bmp.width; c.height = bmp.height;
  const g = c.getContext('2d'); g.drawImage(bmp, 0, 0); return [...g.getImageData(x, y, 1, 1).data, bmp.width, bmp.height];
}, [bytes.toString('base64'), mime, x, y]);
const quiet = async page => {
  expect(await page.evaluate(() => window.__pwned)).toBeUndefined();
  expect(dialogs).toEqual([]);
  expect(outside).toEqual([]);
  expect(hits).toEqual([]);
};
const refused = async (page, toast, line) => {
  await expect(page.locator('#toast')).toHaveClass(/\bon\b/);
  await expect(page.locator('#toastt')).toHaveText(toast);
  await expect(page.locator('#toast')).toHaveAttribute('role', 'alert');
  await expect(page.locator('#v-tool .errline')).toHaveText(line);
  // The file is at fault, not the app: said at once, without the alert role a tool page hangs Report bug on.
  await expect(page.locator('#v-tool .errline')).toHaveAttribute('role', 'status');
  await expect(page.locator('#v-tool .errline')).toHaveAttribute('aria-live', 'assertive');
  await expect(page.locator('#win [data-ok-bug]')).toHaveCount(0);
  await expect(page.locator('#v-tool .drop b')).toHaveText('Drop an SVG here, or choose one');
  await expect(page.locator('#v-tool .drop')).toContainText('One file · up to 10 MB · up to 8,192 px on a side');
  await expect(page.locator('#v-tool .drop [data-fi="pick"]')).toHaveText('Choose file…');
  await expect(page.locator('#v-tool .fi-fbar')).toHaveCount(0);
  await expect(page.locator('#status')).toHaveText('Choose an SVG to begin.');
  await expect(page.locator('#b-act')).toBeDisabled();
  await expect(page.locator('#b-actl')).toHaveText('Convert to PNG');
  expect(await buttonCount(page)).toBe(1);
};

test('the tile for an SVG opens Convert a picture laid out for that one SVG', async ({ page, request }) => {
  const { problems } = await openSvg(page, request, SIMPLE);
  await ready(page);
  await expect(page.locator('#toolhead h1')).toHaveText('Convert a picture');
  await expect(page.locator('#toolhead p')).toHaveText(LEDE);
  await expect(page.locator('#v-tool .ok-iback')).toContainText('Back to tool choice');
  // The file, with Change file in the work area and nothing of the kind in the bar.
  const row = page.locator('#v-tool .fi-fbar');
  await expect(row.locator('b')).toHaveText('simple.svg');
  await expect(row.locator('span.mono')).toHaveText(/^\d+ B · 32 × 24$/);
  await expect(row.locator('a.link')).toHaveText('Change file');
  await expect(page.locator('#abar a, #abar [data-fi="pick"]')).toHaveCount(0);
  // Save as: seven formats as one segmented choice, PNG chosen.
  const seg = page.locator('#v-tool .seg[aria-label="Save as"]');
  await expect(seg).toHaveAttribute('role', 'group');
  await expect(seg.locator('button')).toHaveText(FORMATS.map(f => f[0]));
  await expect(seg.locator('button[aria-pressed="true"]')).toHaveText(['PNG']);
  await expect(page.locator('#v-tool .card', { has: page.locator('.seg') }).locator('h2')).toHaveText('Save as');
  await expect(page.locator('#v-tool .card', { has: page.locator('.seg') }).locator('p.help')).toHaveText(NOTE);
  await expect(page.locator('#v-tool .rnote')).toHaveCount(0);
  // The preview: the picture drawn from the file, on the squares, with its caption.
  const card = page.locator('#v-tool .card', { has: page.locator('figure') });
  await expect(card.locator('h2')).toHaveText('simple.svg · 32 × 24');
  const img = card.locator('.fi-figbox.wsurface img');
  await expect(img).toHaveAttribute('alt', 'Preview of simple.svg');
  await expect(img).toHaveAttribute('src', /^blob:/);
  await expect.poll(() => img.evaluate(i => [i.naturalWidth, i.naturalHeight])).toEqual([32, 24]);
  expect(await card.locator('.fi-figbox').evaluate(e => getComputedStyle(e).backgroundImage)).toContain('conic-gradient');
  await expect(card.locator('figcaption')).toHaveText('The squares show where the drawing is see-through.');
  // What is shown is a PNG made from the file, never the file itself.
  expect(await img.evaluate(async i => (await (await fetch(i.src)).blob()).type)).toBe('image/png');
  await expect(page.locator('#v-tool svg circle, #v-tool svg rect[fill="#ef4444"]')).toHaveCount(0);
  // One button: it names the format.
  await expect(page.locator('#status')).toHaveText('A new file is saved. The SVG stays as it is.');
  await expect(page.locator('#b-actl')).toHaveText('Convert to PNG');
  await expect(page.locator('#b-act')).toHaveClass(/\bprimary\b/);
  expect(await buttonCount(page)).toBe(1);
  // Nothing of the photo batch: no presets, no steps, no folder.
  await expect(page.locator('#v-tool #ib-presets, #v-tool .fi-steps, #v-tool [data-fi="folder"]')).toHaveCount(0);
  expect(await noHorizontalOverflow(page)).toBe(true);
  // Back to the tool choice and the tile again: the same file is there again.
  await page.locator('#v-tool .ok-iback').click();
  await expect(page.locator('#v-intake')).toBeVisible();
  await page.locator('#v-intake [data-ok-pick="image_converter"]').click();
  await expect(row.locator('b')).toHaveText('simple.svg');
  await ready(page);
  await expect(page.locator('#toolhead p')).toHaveText(LEDE);
  expect(problems).toEqual([]);
});

test('each of the seven formats converts and saves in one press, and the saved bytes are that format', async ({ page, request }) => {
  const posts = [];
  page.on('request', r => { if (r.method() === 'POST' && new URL(r.url()).pathname === '/api/convert/image') posts.push(r.postData() || ''); });
  const { problems } = await openSvg(page, request, SIMPLE);
  await ready(page);
  const source = await fs.readFile(SIMPLE);
  let n = 0;
  for (const [label, extension, signature] of FORMATS) {
    await format(page, label).click();
    await expect(format(page, label)).toHaveAttribute('aria-pressed', 'true');
    await expect(page.locator('#v-tool .seg[aria-label="Save as"] button[aria-pressed="true"]')).toHaveCount(1);
    await expect(page.locator('#b-actl')).toHaveText(`Convert to ${label}`);
    await expect(page.locator('#status')).toHaveText('A new file is saved. The SVG stays as it is.');
    expect(await buttonCount(page)).toBe(1);
    const out = await convert(page, n += 1);
    expect(out.name).toBe(`simple.${extension}`);
    expect(out.bytes.subarray(0, signature.length)).toEqual(signature);
    if (label === 'WebP') expect(out.bytes.subarray(8, 12).toString('ascii')).toBe('WEBP');
    expect(out.bytes.length).toBeGreaterThan(signature.length + 20);
    // Said once, in the status line, with Show in Finder; the button still names the format.
    await expect(page.locator('#status')).toHaveText(`Saved simple.${extension}. Show in Finder`);
    await expect(page.locator('#status')).toHaveClass(/\bok\b/);
    await expect(page.locator('#status a.link')).toHaveText('Show in Finder');
    await expect(page.locator('#b-actl')).toHaveText(`Convert to ${label}`);
    await expect(page.locator('#b-act')).toBeEnabled();
    await expect(page.locator('#toast.on')).toHaveCount(0);
    expect(await buttonCount(page)).toBe(1);
    expect(posts).toHaveLength(n);
    expect(posts.at(-1)).toContain(`name="target_format"\r\n\r\n${extension}\r\n`);
    expect(posts.at(-1)).toContain('filename="simple.png"'); // the PNG drawn here is what the engine gets, never the SVG
    expect(posts.at(-1)).not.toContain('<svg');
  }
  // The sizes are the file's: 32 × 24 in the formats a browser reads back.
  expect((await pixel(page, (await saved(page))[1].bytes, 'image/png', 1, 1))).toEqual([239, 68, 68, 255, 32, 24]);
  await page.locator('#status a.link').click();
  expect(await calls(page, 'result_reveal')).toHaveLength(1);
  expect(await fs.readFile(SIMPLE)).toEqual(source);
  await quiet(page);
  expect(problems).toEqual([]);
});

test('JPEG and BMP say see-through areas are filled with white, and are; PNG and WebP keep them', async ({ page, request }) => {
  const { problems } = await openSvg(page, request, await write('badge.svg', SEE_THROUGH));
  await ready(page);
  const note = page.locator('#v-tool .rnote');
  const out = {};
  let n = 0;
  for (const [label, extension] of FORMATS) {
    await format(page, label).click();
    if (label === 'JPEG' || label === 'BMP') {
      await expect(note).toHaveText(`A ${label} can’t have see-through areas, so they are filled with white. Save as PNG or WebP to keep them clear.`);
      await expect(note).toHaveAttribute('role', 'note');
      // Under the formats, above the line about how the file is drawn.
      expect(await page.locator('#v-tool .card', { has: page.locator('.rnote') }).evaluate(c => [...c.children].map(e => e.className.split(' ')[0] || e.tagName.toLowerCase()))).toEqual(['h2', 'seg', 'rnote', 'help']);
    } else await expect(note).toHaveCount(0);
    expect(await buttonCount(page)).toBe(1);
    if (['JPEG', 'BMP', 'PNG', 'WebP'].includes(label)) out[label] = (await convert(page, n += 1)).bytes;
  }
  // The corner is outside the disc: clear in PNG and WebP, white in JPEG and BMP. The middle is the disc's blue.
  for (const [label, mime] of [['PNG', 'image/png'], ['WebP', 'image/webp']]) {
    expect((await pixel(page, out[label], mime, 1, 1))[3], label).toBe(0);
    const middle = await pixel(page, out[label], mime, 32, 24);
    expect(middle.slice(3), label).toEqual([255, 64, 48]);
    expect(Math.abs(middle[0] - 37) + Math.abs(middle[1] - 99) + Math.abs(middle[2] - 235), label).toBeLessThan(label === 'PNG' ? 1 : 24); // WebP is lossy
  }
  for (const [label, mime] of [['JPEG', 'image/jpeg'], ['BMP', 'image/bmp']]) {
    const corner = await pixel(page, out[label], mime, 1, 1);
    expect(corner[3], label).toBe(255);
    for (const channel of corner.slice(0, 3)) expect(channel, label).toBeGreaterThanOrEqual(250);
    const middle = await pixel(page, out[label], mime, 32, 24);
    expect(Math.abs(middle[0] - 37) + Math.abs(middle[1] - 99) + Math.abs(middle[2] - 235), label).toBeLessThan(24);
  }
  // The preview stays the drawing itself, with its clear corner.
  expect(await page.locator('#v-tool .fi-figbox img').evaluate(i => { const c = document.createElement('canvas'); c.width = i.naturalWidth; c.height = i.naturalHeight; const g = c.getContext('2d'); g.drawImage(i, 0, 0); return g.getImageData(1, 1, 1, 1).data[3]; })).toBe(0);
  expect(problems).toEqual([]);
});

test('an SVG that cannot be read goes back to the drop zone with the reason, once as a toast and as a line that stays', async ({ page, request }) => {
  const { problems } = await openSvg(page, request, await write('logo.svg', '<svg xmlns="http://www.w3.org/2000/svg" width="10" height="10"><rect'));
  await refused(page, 'This SVG file could not be read.', 'logo.svg could not be read as an SVG. Choose another file.');
  expect(await noHorizontalOverflow(page)).toBe(true);
  // Not an SVG at all, an empty file, a picture with an SVG's name.
  for (const [name, body] of [['notes.svg', 'just words'], ['empty.svg', ''], ['photo.svg', noisy(8, 8)], ['page.svg', '<html xmlns="http://www.w3.org/1999/xhtml"><body>hi</body></html>']]) {
    await pick(page, '#v-tool .drop [data-fi="pick"]', await write(name, body));
    await refused(page, 'This SVG file could not be read.', `${name} could not be read as an SVG. Choose another file.`);
  }
  // No size, a side over 8,192 px, more than 40 megapixels.
  for (const [name, attrs] of [['nosize.svg', ''], ['percent.svg', 'width="100%" height="100%"'], ['wide.svg', 'width="8193" height="10"'], ['tall.svg', 'width="10" height="8193"'], ['huge.svg', 'width="8000" height="5001"'], ['enormous.svg', 'width="1000000" height="1000000"']]) {
    await pick(page, '#v-tool .drop [data-fi="pick"]', await write(name, `<svg xmlns="http://www.w3.org/2000/svg" ${attrs}><rect width="1" height="1"/></svg>`));
    await refused(page, 'This SVG has no size, or is larger than 40 megapixels.', 'This SVG has no size, or is larger than 40 megapixels. Choose another file.');
  }
  // Over 10 MiB.
  await pick(page, '#v-tool .drop [data-fi="pick"]', await write('big.svg', `<svg xmlns="http://www.w3.org/2000/svg" width="10" height="10"><!--${'x'.repeat(10 * 1024 * 1024)}--></svg>`));
  await refused(page, 'SVG files must be smaller than 10 MB.', 'SVG files must be smaller than 10 MB. Choose another file.');
  expect(await saved(page)).toHaveLength(0);
  // Another file is chosen from the drop zone: the line goes and the page is ready.
  await pick(page, '#v-tool .drop [data-fi="pick"]', SIMPLE);
  await ready(page);
  await expect(page.locator('#v-tool .errline')).toHaveCount(0);
  await expect(page.locator('#v-tool .fi-fbar b')).toHaveText('simple.svg');
  expect((await convert(page, 1)).name).toBe('simple.png');
  expect(problems).toEqual([]);
});

// Everything an SVG can carry that runs or loads, each pointed at the beacon. The green disc is the only drawing.
const hostile = b => `<?xml version="1.0"?>
<?xml-stylesheet type="text/css" href="${b}/pi.css"?>
<!DOCTYPE svg PUBLIC "-//W3C//DTD SVG 1.1//EN" "${b}/dtd.dtd">
<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" width="64" height="48" onload="window.__pwned='onload';new Image().src='${b}/onload'" style="background:url(${b}/style-attr.png)">
  <script>window.__pwned='script';new Image().src='${b}/script'</script>
  <script xlink:href="${b}/script.js"/>
  <style>@import url("${b}/import.css"); circle{fill:url(${b}/css-fill.svg#p)} @font-face{font-family:x;src:url(${b}/font.woff)}</style>
  <foreignObject width="64" height="48"><body xmlns="http://www.w3.org/1999/xhtml"><img src="${b}/fo-img.png" onerror="window.__pwned='onerror'"/><iframe src="${b}/frame"></iframe><script>window.__pwned='fo-script'</script></body></foreignObject>
  <image href="${b}/image.png" width="10" height="10"/>
  <image xlink:href="${b}/xlink-image.png" width="10" height="10"/>
  <image href="data:image/svg+xml;base64,${Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="4" height="4"><image href="${b}/nested.png" width="4" height="4"/></svg>`).toString('base64')}" width="10" height="10"/>
  <use href="${b}/use.svg#a"/>
  <use xlink:href="${b}/xlink-use.svg#a"/>
  <rect width="8" height="8" fill="url(${b}/paint.svg#p)" stroke="u\\72l(${b}/escaped)" filter="url(${b}/filter.svg#f)" mask="url('${b}/mask.svg#m')" clip-path="image-set('${b}/set.png' 1x)"/>
  <a href="javascript:window.__pwned='link'"><rect width="4" height="4" onclick="window.__pwned='click'"/></a>
  <animate attributeName="href" values="javascript:window.__pwned='animate'"/>
  <set attributeName="onload" to="window.__pwned='set'"/>
  <feImage href="${b}/feimage.png"/>
  <text x="2" y="12" font-family="url(${b}/font)" onfocus="window.__pwned='focus'">hi</text>
  <circle cx="32" cy="24" r="10" fill="#16a34a" onmouseover="window.__pwned='over'"/>
</svg>`;

test('a hostile SVG is drawn safely: nothing runs, nothing is fetched, and only its drawing is converted', async ({ page, request }) => {
  const { problems } = await openSvg(page, request, await write('hostile.svg', hostile(B())));
  await ready(page);
  await expect(page.locator('#v-tool .fi-fbar span.mono')).toHaveText(/ · 64 × 48$/);
  // What was handed to the image: drawing elements only, and not one address.
  const drawn = await page.evaluate(() => window.__drawn);
  expect(drawn.length).toBeGreaterThan(0);
  for (const markup of drawn) {
    for (const never of [B(), `127.0.0.1:${beacon.address().port}`, 'script', 'pwned', 'foreignObject', '<image', '<style', 'style=', 'import', 'javascript', 'data:', 'xlink', 'iframe', 'animate', '<set', 'feImage', 'DOCTYPE', 'stylesheet', 'onload', 'onclick', 'onmouseover', 'onfocus', 'url(', '\\']) expect(markup, never).not.toContain(never);
    expect(markup).toContain('<circle cx="32" cy="24" r="10" fill="#16a34a"/>');
  }
  // It converts: the disc is there, the rest is clear.
  const png = await convert(page, 1);
  expect(await pixel(page, png.bytes, 'image/png', 32, 24)).toEqual([22, 163, 74, 255, 64, 48]);
  expect((await pixel(page, png.bytes, 'image/png', 60, 44))[3]).toBe(0);
  expect(await pixel(page, png.bytes, 'image/png', 2, 2)).toEqual([0, 0, 0, 255, 64, 48]); // the square whose paint pointed outside keeps SVG's own black
  await format(page, 'PDF').click();
  expect((await convert(page, 2)).bytes.subarray(0, 5).toString()).toBe('%PDF-');
  // The file itself never became part of the window.
  await expect(page.locator('#win foreignObject, #win iframe, #win image, #win circle[fill="#16a34a"], #win script:not([src])')).toHaveCount(0);
  await page.waitForTimeout(400); // a request or a script that was going to happen has happened by now
  await quiet(page);
  expect(problems).toEqual([]);
});

test('the checks above can see a script and a request: the same file put into a page as markup does both', async ({ page }) => {
  // Not the app: a blank page of the test origin, where the hostile file is written in as markup, as the app never does.
  await page.goto(`${UI}/assets/officekit-app.css`);
  await page.evaluate(markup => { const box = document.createElement('div'); document.documentElement.append(box); box.innerHTML = markup.slice(markup.indexOf('<svg')); const s = document.createElement('script'); s.textContent = box.querySelector('script').textContent; document.documentElement.append(s); }, hostile(B()));
  await expect.poll(() => hits.length).toBeGreaterThan(0);
  expect(outside.length).toBeGreaterThan(0);
  expect(await page.evaluate(() => window.__pwned)).toBe('script');
});

test('an SVG that repeats itself without end, or hides a very large picture, is refused without stalling the window', async ({ page, request }) => {
  const { problems } = await openSvg(page, request, SIMPLE);
  await ready(page);
  // Ten layers, each using the one below ten times.
  const layers = ['<g id="l0"><rect width="1" height="1"/></g>'];
  for (let i = 1; i <= 10; i += 1) layers.push(`<g id="l${i}">${`<use href="#l${i - 1}"/>`.repeat(10)}</g>`);
  const started = Date.now();
  await pick(page, '#v-tool .fi-fbar [data-fi="pick"]', await write('bomb.svg', `<svg xmlns="http://www.w3.org/2000/svg" width="64" height="48"><defs>${layers.join('')}</defs><use href="#l10"/></svg>`));
  await refused(page, 'This SVG file could not be read.', 'bomb.svg could not be read as an SVG. Choose another file.');
  // Text that grows a thousand million times when read (entities inside entities): the parser stops it.
  const entities = ['<!ENTITY e0 "aaaaaaaaaa">']; for (let i = 1; i <= 9; i += 1) entities.push(`<!ENTITY e${i} "${`&e${i - 1};`.repeat(10)}">`);
  await pick(page, '#v-tool .drop [data-fi="pick"]', await write('laughs.svg', `<?xml version="1.0"?><!DOCTYPE svg [${entities.join('')}]><svg xmlns="http://www.w3.org/2000/svg" width="64" height="48"><text>&e9;</text></svg>`));
  await refused(page, 'This SVG file could not be read.', 'laughs.svg could not be read as an SVG. Choose another file.');
  expect(Date.now() - started).toBeLessThan(15_000);
  // The window still answers.
  await pick(page, '#v-tool .drop [data-fi="pick"]', SIMPLE);
  await ready(page);
  expect(await saved(page)).toHaveLength(0);
  await quiet(page);
  expect(problems).toEqual([]);
});

test('a file name is shown as text, whatever it holds', async ({ page, request }) => {
  const name = '<img src=x onerror=window.__pwned=1>&amp;"\'.svg';
  const { problems } = await openSvg(page, request, await write(name, SEE_THROUGH));
  await ready(page);
  await expect(page.locator('#v-tool .fi-fbar b')).toHaveText(name);
  await expect(page.locator('#v-tool .card', { has: page.locator('figure') }).locator('h2')).toHaveText(`${name} · 64 × 48`);
  await expect(page.locator('#v-tool .fi-figbox img')).toHaveAttribute('alt', `Preview of ${name}`);
  await expect(page.locator('#v-tool img[src="x"], #win img[onerror]')).toHaveCount(0);
  expect((await convert(page, 1)).name).toBe('<img src=x onerror=window.__pwned=1>&amp;"\'.png');
  await expect(page.locator('#status')).toContainText('Saved <img src=x onerror=window.__pwned=1>&amp;"\'.png.');
  // The same name on a file that is refused.
  await pick(page, '#v-tool .fi-fbar [data-fi="pick"]', await write('<b onmouseover=window.__pwned=2>x.svg', 'no'));
  await expect(page.locator('#v-tool .errline')).toHaveText('<b onmouseover=window.__pwned=2>x.svg could not be read as an SVG. Choose another file.');
  await expect(page.locator('#v-tool .errline b')).toHaveCount(0);
  await quiet(page);
  expect(problems).toEqual([]);
});

test('when the preview cannot be drawn the page says so and the file can still be converted', async ({ page, request }) => {
  // The first drawing fails in the browser (not the file's fault); the next one works.
  await page.addInitScript(() => { window.__failDecode = 1; });
  const { problems } = await openSvg(page, request, SIMPLE);
  const card = page.locator('#v-tool .card').last();
  await expect(card).toContainText('No preview for this file. You can still convert it.');
  await expect(card.locator('h2')).toHaveText('simple.svg');
  await expect(card.locator('img')).toHaveCount(0);
  await expect(page.locator('#v-tool .fi-fbar b')).toHaveText('simple.svg');
  await expect(page.locator('#v-tool .errline')).toHaveCount(0);
  await expect(page.locator('#toast.on')).toHaveCount(0);
  await expect(page.locator('#status')).toHaveText('A new file is saved. The SVG stays as it is.');
  await ready(page);
  expect(await buttonCount(page)).toBe(1);
  const out = await convert(page, 1);
  expect(out.name).toBe('simple.png');
  expect(await pixel(page, out.bytes, 'image/png', 1, 1)).toEqual([239, 68, 68, 255, 32, 24]);
  // A file that cannot be drawn at the press either goes back to the drop zone.
  await page.evaluate(() => { window.__failDecode = 99; });
  await pick(page, '#v-tool .fi-fbar [data-fi="pick"]', await write('later.svg', SEE_THROUGH));
  await expect(page.locator('#v-tool .card').last()).toContainText('No preview for this file. You can still convert it.');
  await page.locator('#b-act').click();
  await refused(page, 'This SVG file could not be read.', 'later.svg could not be read as an SVG. Choose another file.');
  expect(await saved(page)).toHaveLength(1);
  expect(problems).toEqual([]);
});

test('a cancelled save, an engine refusal and a service failure each leave the page ready to try again', async ({ page, request }) => {
  const { problems } = await openSvg(page, request, SIMPLE);
  await ready(page);
  await page.evaluate(() => { window.__saveStates = ['cancelled']; });
  await page.locator('#b-act').click();
  await expect(page.locator('#status')).toHaveText('Save cancelled.');
  await ready(page);
  expect(await buttonCount(page)).toBe(1);
  // The engine refuses the picture: the user's to mend, so not an alert.
  let status = 422;
  await page.route('**/api/convert/image', route => route.fulfill({ status, json: { detail: 'The file or requested format cannot be converted. Check the input and try again.' } }));
  await page.locator('#b-act').click();
  const line = page.locator('#v-tool .errline');
  await expect(line).toHaveText('The file or requested format cannot be converted. Check the input and try again.');
  await expect(line).toHaveAttribute('role', 'status');
  await expect(page.locator('#status')).toHaveText('A new file is saved. The SVG stays as it is.');
  await ready(page);
  expect(await buttonCount(page)).toBe(1);
  // The service fails: an alert.
  status = 500;
  await page.locator('#b-act').click();
  await expect(line).toHaveAttribute('role', 'alert');
  await ready(page);
  // Another format clears it.
  await format(page, 'TIFF').click();
  await expect(line).toHaveCount(0);
  expect(await saved(page)).toHaveLength(1); // the save panel that was closed; nothing after it reached a save
  expect(problems.filter(p => !/status of 500|status of 422/.test(p))).toEqual([]);
});

test('the keyboard reaches the formats and Change file, and the choice keeps the focus', async ({ page, request }) => {
  const { problems } = await openSvg(page, request, SIMPLE);
  await ready(page);
  const at = () => page.evaluate(() => { const a = document.activeElement; return a ? (a.dataset.v ? `format:${a.dataset.v}` : a.dataset.fi ? `link:${a.dataset.fi}` : a.id || a.tagName) : ''; });
  const tabTo = async want => { const seen = []; for (let i = 0; i < 80; i += 1) { await page.keyboard.press('Tab'); seen.push(await at()); if (seen.at(-1) === want) return seen; } throw new Error(`Tab never reached ${want}: ${[...new Set(seen)].join(' ')}`); };
  await page.locator('#toolhead h1').click();
  const seen = await tabTo('format:pdf');
  // Change file comes before the formats, and each of the seven is a stop, in the order shown.
  expect(seen.slice(seen.indexOf('link:pick'))).toEqual(['link:pick', 'format:jpg', 'format:png', 'format:webp', 'format:bmp', 'format:ico', 'format:tiff', 'format:pdf']);
  await page.keyboard.press('Space');
  await expect(format(page, 'PDF')).toHaveAttribute('aria-pressed', 'true');
  await expect(page.locator('#b-actl')).toHaveText('Convert to PDF');
  expect(await at()).toBe('format:pdf'); // the press did not throw the focus away
  expect(await page.locator('#v-tool [data-v="pdf"]').evaluate(e => e.matches(':focus-visible'))).toBe(true);
  await page.keyboard.press('Shift+Tab');
  expect(await at()).toBe('format:tiff');
  await page.keyboard.press('Enter');
  await expect(format(page, 'TIFF')).toHaveAttribute('aria-pressed', 'true');
  expect(await at()).toBe('format:tiff');
  // Change file is a button to the keyboard and to VoiceOver, and Return opens the picker.
  const change = page.locator('#v-tool .fi-fbar [data-fi="pick"]');
  expect(await change.evaluate(e => [e.getAttribute('role'), e.getAttribute('tabindex')])).toEqual(['button', '0']);
  await change.focus();
  const chooser = page.waitForEvent('filechooser');
  await page.keyboard.press('Enter');
  const fc = await chooser;
  expect(fc.isMultiple()).toBe(false);
  expect(await page.evaluate(() => window.__calls.filter(c => c.command === 'file_selection_open').length)).toBe(1); // only the first choice was the native picker
  await fc.setFiles(await write('second.svg', SEE_THROUGH));
  await expect(page.locator('#v-tool .fi-fbar b')).toHaveText('second.svg');
  await ready(page);
  // ⌘↩ converts.
  await page.keyboard.press('Meta+Enter');
  await expect.poll(async () => (await saved(page)).map(s => s.name)).toEqual(['second.tiff']);
  expect(problems).toEqual([]);
});

test('every state fits a 1100 px window without scrolling sideways, a long name included', async ({ page, request }) => {
  await page.setViewportSize({ width: 1100, height: 760 });
  const long = `${'A very long drawing name that goes on '.repeat(5)}.svg`;
  const wide = '<svg xmlns="http://www.w3.org/2000/svg" width="4000" height="40"><rect width="4000" height="40" fill="#0ea5e9"/></svg>';
  const { problems } = await openSvg(page, request, await write(long, wide));
  await ready(page);
  const fits = async () => { expect(await noHorizontalOverflow(page)).toBe(true); expect(await page.locator('#v-tool .tool').evaluate(t => [...t.querySelectorAll('*')].every(e => e.getBoundingClientRect().right <= t.getBoundingClientRect().right + 1))).toBe(true); expect(await buttonCount(page)).toBeLessThanOrEqual(3); };
  await fits();
  // The seven formats stay on one row, and a very wide drawing stays inside its box.
  expect(await page.locator('#v-tool .seg[aria-label="Save as"] button').evaluateAll(b => new Set(b.map(x => Math.round(x.getBoundingClientRect().top))).size)).toBe(1);
  expect(await page.locator('#v-tool .fi-figbox').evaluate(box => { const i = box.querySelector('img').getBoundingClientRect(), b = box.getBoundingClientRect(); return i.left >= b.left - 1 && i.right <= b.right + 1 && i.height > 0; })).toBe(true);
  await format(page, 'JPEG').click();
  await fits();
  await convert(page, 1);
  await fits();
  await pick(page, '#v-tool .fi-fbar [data-fi="pick"]', await write(`${'Unreadable '.repeat(20)}.svg`, 'no'));
  await expect(page.locator('#v-tool .errline')).toBeVisible();
  await fits();
  expect(problems).toEqual([]);
});

test('under the packaged Content-Security-Policy the SVG is drawn and converted, and nothing is refused', async ({ page, request }) => {
  const { problems, seen } = await openSvg(page, request, await write('policy.svg', hostile(B())), { csp: true });
  await ready(page);
  expect(seen.served).toContain('/');
  await expect.poll(() => page.locator('#v-tool .fi-figbox img').evaluate(i => i.naturalWidth)).toBe(64);
  const png = await convert(page, 1);
  expect(await pixel(page, png.bytes, 'image/png', 32, 24)).toEqual([22, 163, 74, 255, 64, 48]);
  await format(page, 'JPEG').click();
  expect((await convert(page, 2)).bytes.subarray(0, 3)).toEqual(Buffer.from([0xff, 0xd8, 0xff]));
  await page.waitForTimeout(400);
  expect(seen.violations).toEqual([]);
  expect(seen.problems).toEqual([]);
  await quiet(page);
  expect(problems).toEqual([]);
});

test('the policy check can see a refusal: a policy without blob pictures stops the drawing, and the page says there is no preview', async ({ page, request }) => {
  const { seen } = await openSvg(page, request, SIMPLE, { csp: true, header: policy({ 'img-src': "'self' data:" }) });
  await expect(page.locator('#v-tool .card').last()).toContainText('No preview for this file. You can still convert it.');
  expect(seen.violations.filter(v => /^img-src refused blob/.test(v)).length).toBeGreaterThan(0);
  await quiet(page);
});

test('Convert a picture opened from Tools is still the photo page, and an SVG chosen or dropped there opens the SVG layout', async ({ page, request }) => {
  const photos = path.join(dir, 'Photos'); await fs.mkdir(photos, { recursive: true });
  for (const name of ['a.png', 'b.png']) await fs.writeFile(path.join(photos, name), noisy(8, 8, name.charCodeAt(0)));
  const dropped = await select(request, [await write('dropped.svg', SEE_THROUGH)]), folder = await select(request, [photos]);
  await native(page, [await select(request, [SIMPLE]), await select(request, [SIMPLE])]);
  await serveCatalogue(page, { tools: ['image_converter', 'image_batch', 'image_resize'].map(id => rec(id, id, 'Images')) });
  const problems = await openApp(page);
  await goTool(page, 'image_converter');
  // The photo page as before: presets, steps, the photo drop zone, Save.
  await expect(page.locator('#v-tool #ib-presets')).toBeVisible();
  await expect(page.locator('#v-tool .drop b')).toHaveText('Drop photos or a folder here, or choose them');
  await expect(page.locator('#toolhead p')).toHaveText('Save a batch of photos as JPEG, PNG or WebP in a new folder; the originals are never changed.');
  await expect(page.locator('#b-actl')).toHaveText('Save');
  // "Choose files…" answers one SVG: the page lays itself out for it instead of saying it found no photos.
  await page.locator('#v-tool [data-fi="files"]').first().click();
  await expect(page.locator('#v-tool .fi-fbar b')).toHaveText('simple.svg');
  await expect(page.locator('#toolhead p')).toHaveText(LEDE);
  await expect(page.locator('#v-tool #ib-presets')).toHaveCount(0);
  await ready(page);
  await expect(page.locator('#b-actl')).toHaveText('Convert to PNG');
  expect(await buttonCount(page)).toBe(1);
  expect((await convert(page, 1)).name).toBe('simple.png');
  // Another tool, then Convert a picture from Tools again: the photo page, not the SVG.
  await goTool(page, 'image_batch');
  await goTool(page, 'image_converter');
  await expect(page.locator('#v-tool #ib-presets')).toBeVisible();
  await expect(page.locator('#v-tool .fi-fbar')).toHaveCount(0);
  await expect(page.locator('#toolhead p')).toHaveText('Save a batch of photos as JPEG, PNG or WebP in a new folder; the originals are never changed.');
  // One SVG dropped on the photo page: the SVG layout again, with that file.
  await drop(page, dropped);
  await expect(page.locator('#v-tool .fi-fbar b')).toHaveText('dropped.svg');
  await expect(page.locator('#toolhead p')).toHaveText(LEDE);
  await ready(page);
  expect(await buttonCount(page)).toBe(1);
  // A folder of photos dropped on the SVG layout: the photo page takes it, and nothing of the SVG is left.
  await drop(page, folder, { intakeKind: 'folder', displayNames: ['Photos'] });
  await expect(page.locator('#v-tool .fi-plist .fi-pi')).toHaveText(['a.png', 'b.png']);
  await expect(page.locator('#v-tool .ok-svg, #v-tool .fi-fbar')).toHaveCount(0);
  await expect(page.locator('#toolhead p')).toHaveText('Save a batch of photos as JPEG, PNG or WebP in a new folder; the originals are never changed.');
  await expect(page.locator('#b-actl')).toHaveText('Save 2 photos');
  expect(await buttonCount(page)).toBeLessThanOrEqual(3);
  // The other photo pages do not take an SVG: Resize a picture still says there are no photos.
  await goTool(page, 'image_resize');
  await page.locator('#v-tool [data-fi="files"]').first().click();
  await expect(page.locator('#status')).toHaveText('No photos found in that selection. Choose JPEG, PNG, WebP, HEIC, GIF, TIFF or BMP files.');
  expect(problems).toEqual([]);
});
