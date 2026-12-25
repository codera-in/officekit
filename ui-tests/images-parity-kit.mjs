import zlib from 'node:zlib';
import { expect } from '@playwright/test';
import { goTool } from './go-tool.mjs';
import { openApp, rec, serveCatalogue } from './catalogue-real.mjs';

// What the image parity spec shares: the shipped page on the real local API with the native bridge stubbed
// (saves and copies are recorded in window.__calls), and small PNGs made here.
export const API = `http://127.0.0.1:${process.env.OFFICEKIT_UI_TEST_API_PORT || '19873'}`;
export const AUTH = { authorization: `Bearer ${process.env.OFFICEKIT_UI_TEST_TOKEN}` };
const GRANT = { ...AUTH, 'x-officekit-native-grant': process.env.OFFICEKIT_UI_TEST_NATIVE_GRANT_TOKEN };

const CRC = Array.from({ length: 256 }, (_, n) => { let c = n; for (let k = 0; k < 8; k += 1) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c >>> 0; });
const crc = buf => { let c = 0xffffffff; for (const b of buf) c = CRC[(c ^ b) & 255] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };
const chunk = (type, data) => { const out = Buffer.alloc(12 + data.length); out.writeUInt32BE(data.length, 0); out.write(type, 4, 'ascii'); data.copy(out, 8); out.writeUInt32BE(crc(out.subarray(4, 8 + data.length)), 8 + data.length); return out; };
// An RGB PNG; pixel(x, y) → [r, g, b].
export function png(width, height, pixel) {
  const rows = [];
  for (let y = 0; y < height; y += 1) { const row = Buffer.alloc(1 + width * 3); for (let x = 0; x < width; x += 1) row.set(pixel(x, y), 1 + x * 3); rows.push(row); }
  const head = Buffer.alloc(13); head.writeUInt32BE(width, 0); head.writeUInt32BE(height, 4); head[8] = 8; head[9] = 2;
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk('IHDR', head), chunk('IDAT', zlib.deflateSync(Buffer.concat(rows))), chunk('IEND', Buffer.alloc(0))]);
}
export const solid = (w, h, rgb) => png(w, h, () => rgb);
export const noisy = (w, h, seed = 1) => { let v = seed; const next = () => { v = (v * 1103515245 + 12345) & 0x7fffffff; return (v >> 16) & 255; }; return png(w, h, () => [next(), next(), next()]); };
// The width and height a PNG says it has.
export const pngSize = buf => [buf.readUInt32BE(16), buf.readUInt32BE(20)];

// A JPEG with a camera (Apple), a capture time and a GPS position (12°30′ N, 77° E) put in after the start marker.
export function withExif(jpeg) {
  const le16 = n => { const b = Buffer.alloc(2); b.writeUInt16LE(n); return b; }, le32 = n => { const b = Buffer.alloc(4); b.writeUInt32LE(n); return b; };
  const entry = (tag, type, count, value) => Buffer.concat([le16(tag), le16(type), le32(count), value]);
  const ifd0 = Buffer.concat([le16(3), entry(0x010f, 2, 6, le32(50)), entry(0x0132, 2, 20, le32(56)), entry(0x8825, 4, 1, le32(76)), le32(0)]);
  const rational = values => Buffer.concat(values.flatMap(v => [le32(v), le32(1)]));
  const gps = Buffer.concat([le16(4), entry(1, 2, 2, Buffer.from('N\0\0\0')), entry(2, 5, 3, le32(130)), entry(3, 2, 2, Buffer.from('E\0\0\0')), entry(4, 5, 3, le32(154)), le32(0)]);
  const tiff = Buffer.concat([Buffer.from('II*\0'), le32(8), ifd0, Buffer.from('Apple\0'), Buffer.from('2026:12:02 17:41:00\0'), gps, rational([12, 30, 0]), rational([77, 0, 0])]);
  const payload = Buffer.concat([Buffer.from('Exif\0\0'), tiff]);
  return Buffer.concat([jpeg.subarray(0, 2), Buffer.from([0xff, 0xe1, (payload.length + 2) >> 8, (payload.length + 2) & 255]), payload, jpeg.subarray(2)]);
}
// Whether a JPEG still carries an Exif segment.
export function hasExif(bytes) {
  let at = 2;
  while (at + 4 <= bytes.length && bytes[at] === 0xff) {
    const marker = bytes[at + 1];
    if (marker === 0xda || marker === 0xd9) return false;
    const length = bytes.readUInt16BE(at + 2);
    if (marker === 0xe1 && bytes.subarray(at + 4, at + 10).toString('latin1') === 'Exif\0\0') return true;
    at += 2 + length;
  }
  return false;
}

// A native file selection for real paths, as the packaged app hands one over.
export async function select(request, paths) {
  const r = await request.post(`${API}/api/file-selections`, { headers: GRANT, data: { paths, access: 'read' } });
  expect(r.status()).toBe(201);
  return (await r.json()).id;
}
// ids: one tool id, or several (the first is opened). A save is saved, unless window.__saveStates holds 'cancelled'
// next (the native command answers null when the save panel is closed).
export async function start(page, ids, selection = null) {
  const list = [].concat(ids), id = list[0];
  await page.addInitScript(sel => {
    window.__calls = [];
    window.__TAURI__ = { core: { invoke: async (cmd, args) => {
      window.__calls.push({ command: cmd, args: args ?? null });
      if (cmd === 'license_state') return 'active';
      if (cmd === 'license_status') return { device_slots_used: 1, device_slots_allowed: 3 };
      if (cmd === 'file_selection_open') return sel ? { id: sel, displayNames: [], access: 'read' } : null;
      if (cmd === 'file_intake_pending') return [];
      if (cmd === 'result_save') return (window.__saveStates || []).shift() === 'cancelled' ? null : { state: 'saved', name: args.suggestedName };
      return null;
    } }, event: { listen: async () => () => {} } };
  }, selection);
  await serveCatalogue(page, { tools: list.map(x => rec(x, x, 'Images')) });
  const problems = await openApp(page);
  await goTool(page, id);
  await expect(page.locator('#v-tool')).toBeVisible();
  return problems;
}
export async function pick(page, selector, files) {
  const fc = page.waitForEvent('filechooser');
  await page.locator(selector).first().click();
  await (await fc).setFiles(files);
}
export const calls = (page, cmd) => page.evaluate(c => window.__calls.filter(x => x.command === c).map(x => x.args), cmd);
export const saved = async page => (await calls(page, 'result_save')).map(a => ({ name: a.suggestedName, bytes: Buffer.from(a.base64Data, 'base64') }));
