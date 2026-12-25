// The launcher's tool list for the native panel: plain names, groups, other words people type and the small drawings,
// from the same source the window uses (ui/look). Writes src-tauri/launcher-tools.json; tests/launcher-tools.test.mjs
// fails when that file is out of step.
import { readFileSync, writeFileSync } from 'node:fs';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';
import { CALLED, FOLD, GROUP, PAGES, SAME, SAY, TASKS } from '../ui/look/catalog.mjs';
import { PICS } from '../ui/look/pics.mjs';

// Names that are clear only inside their group ("Split") say it all in the launcher.
const CALL = {
  pdf_split: 'Split a PDF', pdf_delete_pages: 'Delete PDF pages', pdf_reorder_pages: 'Reorder PDF pages', pdf_rotate_pages: 'Rotate PDF pages',
  pdf_resize_pages: 'Resize PDF pages', pdf_crop_margins: 'Crop PDF margins', pdf_watermark: 'Watermark a PDF', pdf_page_numbers: 'Add page numbers to a PDF',
  pdf_to_images: 'PDF pages to images', pdf_grayscale: 'Make a PDF gray', pdf_protect: 'Add a password to a PDF', pdf_unlock: 'Remove a PDF password'
};
// A tile is narrow and has the group under its name.
const SHORT = { image_batch: 'Resize or convert' };
const line = (color, width, more = '') => `fill="none" stroke="@${color}" stroke-width="${width}" stroke-linecap="round" stroke-linejoin="round"${more}`;
// The classes of ui/look/look.css (.art .w and so on) as attributes; @name is a colour the panel fills in for light or dark.
const INK = {
  w: 'fill="@paper" stroke="@edge" stroke-width="1.2"', g: 'fill="@gray"', a: 'fill="@accent"', s: 'fill="@soft"', c: 'fill="@cut"', k: 'fill="@ink"', k2: 'fill="@faint"',
  n: 'fill="none" stroke="@accent" stroke-width="2.4"', sq: 'fill="none" stroke="@ink2" stroke-width="2.6"', ap: 'fill="@accent" stroke="@paper" stroke-width="2.5"',
  o: line('gray', 1.2), o2: line('gray', 2.4), l: line('accent', 2), l2: line('accent', 3), l3: line('accent', 4.5), arc: line('gray', 4.5), ring: line('gray', 4.5), arc2: line('accent', 4.5),
  dash: line('gray', 1.6, ' stroke-dasharray="4 4"'), dash2: line('accent', 1.6, ' stroke-dasharray="4 4"'),
  p1: 'fill="@p1"', p2: 'fill="@p2"', p3: 'fill="@p3"', p4: 'fill="@p4"', p5: 'fill="@p5"', x: 'opacity="0.5"', m: '', hl: '', needle: ''
};
export function drawing(id) {
  const body = PICS[id].replace(/ style="[^"]*"/g, '').replace(/ class="([^"]*)"/g, (_, names) => names.split(' ').filter(Boolean).map(name => {
    if (!(name in INK)) throw Error(`${id}: no ink for the class ${name}`);
    return INK[name] && ` ${INK[name]}`;
  }).join('')).replace(/<text /g, '<text font-family="Helvetica" font-weight="700" ').replace(/\d+\.\d{3,}/g, n => String(+(+n).toFixed(2)));
  return `<svg xmlns="http://www.w3.org/2000/svg" width="120" height="76" viewBox="0 0 120 76">${body}</svg>`;
}
// This Mac's faces for the launcher's widgets, in steps of five percent, drawn by the window's own code.
function faces() {
  const window = {};
  vm.runInNewContext(readFileSync(new URL('../ui/data/menubar.js', import.meta.url), 'utf8'), { window });
  const steps = Array.from({ length: 21 }, (_, i) => i * 5);
  return Object.fromEntries(['cpu', 'ram', 'ssd'].map(id => [id, steps.map(value => window.OfficeKitMenuBar.face(id, { value, text: `${value}%` }, 'load').replace(/mf\d+/g, 'mf'))]));
}
export function launcherTools() {
  const task = Object.fromEntries(TASKS.filter(([id]) => id !== 'voice_transcription').map(([id, , name]) => [id, name]));
  const page = Object.fromEntries(PAGES.map(p => [p.id, p]));
  const tools = {};
  for (const p of PAGES) tools[p.id] = { name: CALL[p.id] || task[p.id] || p.name, short: SHORT[p.id] || p.name, group: p.group, words: SAY[p.id] || '', art: p.id };
  // A name that opens part of another tool's page has a plain name when its own is a term, and borrows the page's drawing and group.
  for (const [id, into] of Object.entries(FOLD)) if (!SAME[id]) tools[id] = { ...(CALLED[id] && { name: CALLED[id] }), group: GROUP[id] || page[into].group, art: PICS[id] ? id : into, part: true };
  return { start: [...TASKS.map(([id]) => id), 'units_convert', 'time_zone_converter'].slice(0, 8), same: SAME, tools, art: Object.fromEntries([...new Set(Object.values(tools).map(t => t.art))].map(id => [id, drawing(id)])), faces: faces() };
}
export const target = fileURLToPath(new URL('../src-tauri/launcher-tools.json', import.meta.url));
export const text = () => JSON.stringify(launcherTools(), null, 1) + '\n';
if (process.argv[1] === fileURLToPath(import.meta.url)) writeFileSync(target, text());
