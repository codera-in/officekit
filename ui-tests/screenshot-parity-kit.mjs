import zlib from 'node:zlib';
import { expect } from '@playwright/test';
import { goTool } from './go-tool.mjs';
import { openApp, rec, serveCatalogue } from './catalogue-real.mjs';

// What the screenshot parity specs share: the shipped editor with the shell and the API stood in for, as
// screenshot-real.spec.mjs does. /api/screenshot/edit records the format and the operations it was sent and answers
// with a picture of the size those operations leave (a JPEG or WebP header for those formats).
export const TOOL = rec('screenshot_editor', 'Image editor', 'Images');
export const MEDIA = rec('media_toolkit', 'Media Toolkit', 'Images');

function chunk(type, data) {
  const body = Buffer.concat([Buffer.from(type), data]), len = Buffer.alloc(4), crc = Buffer.alloc(4);
  len.writeUInt32BE(data.length); crc.writeUInt32BE(zlib.crc32(body) >>> 0);
  return Buffer.concat([len, body, crc]);
}
// An RGB PNG; pixel(x, y) → [r, g, b].
export function png(width, height, pixel = () => [255, 255, 255]) {
  const rows = [];
  for (let y = 0; y < height; y += 1) { const row = Buffer.alloc(1 + width * 3); for (let x = 0; x < width; x += 1) row.set(pixel(x, y), 1 + x * 3); rows.push(row); }
  const head = Buffer.alloc(13); head.writeUInt32BE(width, 0); head.writeUInt32BE(height, 4); head[8] = 8; head[9] = 2;
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', head), chunk('IDAT', zlib.deflateSync(Buffer.concat(rows))), chunk('IEND', Buffer.alloc(0))]);
}
// 120 × 80, white, with a blue block at 25,20 (45 × 35): a plain margin on every side.
export const SHOT = png(120, 80, (x, y) => (x >= 25 && x < 70 && y >= 20 && y < 55 ? [0, 68, 204] : [255, 255, 255]));
export const shot = (name = 'shot.png', buffer = SHOT) => ({ name, mimeType: 'image/png', buffer });
const WEBP = Buffer.from('UklGRiIAAABXRUJQVlA4IBYAAAAwAQCdASoBAAEAAwA0JaQAA3AA/vuUAAA=', 'base64');

// natives: command → value, or 'fn:(args, window) => value' evaluated in the page. clip: what the native clipboard
// holds ({ width, height } or null); a native image write is recorded in window.__clipWrites, or refused with clipFail.
export async function start(page, { lic = 'active', tools = [TOOL, MEDIA], natives = {}, clip = null, clipFail = '' } = {}) {
  await page.addInitScript(([lic, natives, clip, clipFail]) => {
    Object.assign(window, { __lic: lic, __calls: [], __listeners: {}, __clipWrites: [], __clipFail: clipFail, __n: natives });
    if (navigator.clipboard) navigator.clipboard.read = async () => [];
    const exempt = new Set(['license_state', 'license_status', 'result_copy_text', 'result_copy_image', 'result_save', 'result_reveal']);
    window.__TAURI__ = {
      core: { invoke: async (cmd, args) => {
        window.__calls.push({ command: cmd, args: args === undefined ? null : JSON.parse(JSON.stringify(args, (k, v) => (k === 'image' || k === 'base64Data') && typeof v === 'string' ? `base64:${v.length}` : v)) });
        if (cmd === 'result_save') window.__saved = (window.__saved || []).concat([{ name: args.suggestedName, base64: args.base64Data }]);
        if (cmd === 'result_copy_image') { if (window.__clipFail) throw window.__clipFail; window.__clipWrites.push('image'); return null; }
        if (cmd === 'license_state') return window.__lic;
        if (cmd === 'license_status') return { device_slots_used: 1, device_slots_allowed: 3 };
        if (!exempt.has(cmd) && window.__lic !== 'active') throw 'license_required';
        const v = window.__n[cmd];
        if (typeof v === 'string' && v.startsWith('fn:')) return (0, eval)(v.slice(3))(args, window);
        if (v !== undefined) return JSON.parse(JSON.stringify(v));
        if (cmd === 'result_save') return { state: 'saved', name: args.suggestedName };
        if (cmd === 'file_intake_pending') return [];
        if (/_permission$/.test(cmd)) return { permission: 'granted' };
        return null;
      } },
      clipboardManager: {
        readImage: async () => { if (!clip) throw new Error('The clipboard does not contain an image.'); return { rgba: async () => new Uint8Array(clip.width * clip.height * 4).fill(255), size: async () => clip }; },
      },
      image: { Image: { new: async (rgba, width, height) => ({ width, height, close: async () => {} }) } },
      event: { listen: async (name, fn) => { (window.__listeners[name] ||= []).push(fn); return () => {}; }, emit: async () => {} },
    };
  }, [lic, natives, clip, clipFail]);
  await serveCatalogue(page, { tools });
  const api = { edits: [], stagings: 0 };
  await page.route('**/api/screenshot/edit', async route => {
    const form = route.request().postDataBuffer() || Buffer.alloc(0), text = form.toString('latin1');
    const field = name => (new RegExp(`name="${name}"\\r\\n\\r\\n([^\\r]*)`).exec(text) || [])[1];
    const format = field('format'), operations = JSON.parse(field('operations') || '[]');
    api.edits.push({ format, operations });
    if (format === 'jpeg') return route.fulfill({ contentType: 'image/jpeg', body: Buffer.from([0xff, 0xd8, 0xff]) });
    if (format === 'webp') return route.fulfill({ contentType: 'image/webp', body: WEBP });
    const at = form.indexOf(Buffer.from([137, 80, 78, 71]));
    let size = at < 0 ? [120, 80] : [form.readUInt32BE(at + 16), form.readUInt32BE(at + 20)];
    for (const op of operations) { if (op.type === 'crop') size = [op.width, op.height]; if (op.type === 'rotate' && (op.quarter_turns ?? 1) % 2) size = [size[1], size[0]]; }
    return route.fulfill({ contentType: 'image/png', body: png(size[0], size[1]) });
  });
  const problems = await openApp(page);
  return { api, problems };
}
export async function openEditor(page) {
  await goTool(page, 'screenshot_editor');
  await expect(page.locator('#v-tool #tab-screenshot')).toBeVisible();
}
// Opens the editor with the test picture and puts the keys on the canvas.
export async function openImage(page, file = shot()) {
  await openEditor(page);
  await page.locator('#screenshot-file-input').setInputFiles(file);
  await expect(page.locator('#screenshot-canvas')).toBeVisible();
  await expect(page.locator('#screenshot-file-name')).toHaveText(file.name);
  await page.locator('#screenshot-tool-select').click();
}
// A native event, given to every listener the page registered for it.
export const fire = (page, name, payload) => page.evaluate(([n, p]) => { for (const fn of window.__listeners[n] || []) fn({ payload: p }); }, [name, payload]);
export const calls = (page, cmd) => page.evaluate(c => window.__calls.filter(x => x.command === c).map(x => x.args), cmd);
export const saved = async page => (await page.evaluate(() => window.__saved || [])).map(s => ({ name: s.name, bytes: Buffer.from(s.base64, 'base64') }));

// A point of the picture, in page coordinates (the canvas is drawn at its displayed size).
export async function at(page, x, y) {
  const canvas = page.locator('#screenshot-canvas'), box = await canvas.boundingBox(), size = await canvas.evaluate(node => ({ width: node.width, height: node.height }));
  return { x: box.x + x * box.width / size.width, y: box.y + y * box.height / size.height };
}
export async function clickAt(page, x, y, options) { const p = await at(page, x, y); await page.mouse.click(p.x, p.y, options); }
export async function drag(page, x, y, width, height) {
  const from = await at(page, x, y), to = await at(page, x + width, y + height);
  await page.mouse.move(from.x, from.y); await page.mouse.down(); await page.mouse.move(to.x, to.y, { steps: 4 }); await page.mouse.up();
}
// The marks of the picture as the editor last sent them for its exact preview (it sends them after every change).
export const marks = api => (api.edits.at(-1) || { operations: [] }).operations;
export const kinds = api => marks(api).map(op => op.type);
// The tool the rail shows as chosen.
export const tool = page => page.evaluate(() => { const on = document.querySelector('#screenshot-toolbar [aria-pressed="true"]'); return on ? on.id.replace('screenshot-tool-', '') : null; });

// Counted buttons (AGENTS.md "Button Limit") on the editor's own screen: visible buttons and menu summaries drawn as
// buttons. Text links, the rail, segmented controls and the items inside a menu are not counted, as in 1.0.190's spec.
export const counted = page => page.evaluate(() => [...document.querySelectorAll('#tab-screenshot :is(button, summary)')]
  .filter(el => el.getClientRects().length > 0 && getComputedStyle(el).visibility !== 'hidden' && /\bbtn\b/.test(el.className)
    && !(el.closest('details') && !el.closest('summary')) && !el.hasAttribute('aria-pressed') && !el.closest('#screenshot-toolbar, #screenshot-options-bar, [role="dialog"]'))
  .map(el => el.id || el.getAttribute('aria-label') || el.textContent.trim().slice(0, 30)));
// The middle of an element takes the pointer: nothing is drawn over it (a menu fades in first, so this waits).
export const takesPointer = locator => expect.poll(() => locator.evaluate(node => { const box = node.getBoundingClientRect(), hit = document.elementFromPoint(box.left + box.width / 2, box.top + box.height / 2); return Boolean(hit && (hit === node || node.contains(hit))); }), `${locator} takes the pointer`).toBe(true);
// Visible items of the options strip whose boxes overlap.
export const stripOverlaps = page => page.evaluate(() => {
  const boxes = [...document.querySelectorAll('#screenshot-options-bar > *')].filter(node => node.getClientRects().length > 0).map(node => ({ name: node.id || node.textContent.trim().slice(0, 20), rect: node.getBoundingClientRect() }));
  const pairs = [];
  for (let i = 0; i < boxes.length; i += 1) for (let j = i + 1; j < boxes.length; j += 1) { const a = boxes[i].rect, b = boxes[j].rect; if (a.left < b.right - 1 && b.left < a.right - 1 && a.top < b.bottom - 1 && b.top < a.bottom - 1) pairs.push([boxes[i].name, boxes[j].name]); }
  return pairs;
});
// One drag event on the window, carrying files ({ name, type, bytes }) or text only. Answers whether it was accepted.
export const windowDrag = (page, type, { files = [], text = null } = {}) => page.evaluate(({ type, files, text }) => {
  const transfer = new DataTransfer();
  for (const file of files) transfer.items.add(new File([Uint8Array.from(atob(file.base64), c => c.charCodeAt(0))], file.name, { type: file.type }));
  if (text != null) transfer.setData('text/plain', text);
  const event = new DragEvent(type, { dataTransfer: transfer, bubbles: true, cancelable: true });
  window.dispatchEvent(event);
  return event.defaultPrevented;
}, { type, files: files.map(f => ({ name: f.name, type: f.type, base64: f.buffer.toString('base64') })), text });
