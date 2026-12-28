// Shared stubs for the Phase C specs (plan 2026-12-19-redesign-phase-c-catalogue): the local API answers the tool
// catalogue and search with fixed records, and the window's buttons can be counted as AGENTS.md asks.
import { expect } from '@playwright/test';
import { routeAuthenticatedApi } from './authenticated-app.mjs';

export const rec = (id, name, category, extra = {}) => ({ id, name, category, tab: 'x', desc: `${name} on this Mac`, icon: 'fa-x', keywords: [], ...extra });
export const CATALOGUE = [
  rec('pdf_merge', 'Merge PDFs', 'PDF & Documents'), rec('pdf_split', 'Split PDF', 'PDF & Documents'), rec('pdf_editor', 'Edit PDF', 'PDF & Documents'),
  rec('loan_emi', 'Loan EMI', 'Calculators'), rec('units_convert', 'Unit converter', 'Unit Converters'),
  rec('image_batch', 'Resize, convert & compress', 'Images'), rec('image_converter', 'Image converter', 'Images', { search_only: true }),
  rec('folder_compare', 'Compare', 'File Utilities', { also_in: ['Developer & network'] }), rec('network_diagnostics', 'Network diagnostics', 'Developer & network'),
  rec('screenshot_editor', 'Screenshot editor', 'Images'), rec('voice_transcription', 'Speech to text', 'Audio & Dictation'),
  rec('storage_analyzer', 'Storage', 'Storage & Cleanup'), rec('system_resources', 'System overview', 'System'), rec('clipboard_manager', 'Clipboard', 'Developer & network'),
];

// state.down: the search answers 503; state.tools: the catalogue; state.search(q): the answer for a query; state.delay(q): ms.
export async function serveCatalogue(page, state = {}) {
  const calls = [];
  await routeAuthenticatedApi(page);
  await page.route('**/api/system/**', route => route.fulfill({ status: 503, json: { detail: 'off' } }));
  await page.route('**/api/storage-scans/latest', route => route.fulfill({ status: 404, json: {} }));
  await page.route('**/api/tools/search**', async route => {
    const q = new URL(route.request().url()).searchParams.get('q') || '';
    calls.push(q);
    if (state.delay) await new Promise(r => setTimeout(r, state.delay(q) || 0));
    if (state.down) return route.fulfill({ status: 503, json: { detail: 'Tool search is unavailable.' } });
    const tools = state.tools || CATALOGUE;
    return route.fulfill({ json: { tools: q ? (state.search ? state.search(q) : tools.filter(t => t.name.toLowerCase().includes(q.toLowerCase()))) : tools } });
  });
  return calls;
}

export async function openApp(page, path = '/') {
  const problems = [];
  page.on('pageerror', e => problems.push(e.message));
  page.on('console', m => { if (m.type() === 'error' && !/Failed to load resource/.test(m.text())) problems.push(m.text()); });
  await page.goto(path);
  // The start view appears once the app has finished starting. On a loaded CI container that can take longer than
  // the 5 s default, which made the first test of a file fail at this line (pdf-editor-real, CI 52221778646).
  await expect(page.locator('#v-start')).toBeVisible({ timeout: 20000 });
  return problems;
}

// Buttons on screen, counted the way the prototype's countButtons does (toggles and tabs excluded).
export const buttonCount = page => page.evaluate(() => {
  const overlay = ['#sheet', '#setup', '#pal'].map(s => document.querySelector(s)).find(e => e && e.classList.contains('on'));
  const root = overlay || document.querySelector('#win');
  return [...root.querySelectorAll('.btn')].filter(b => !b.closest('[aria-pressed]') && b.getAttribute('role') !== 'tab' && b.getClientRects().length
    && getComputedStyle(b).visibility !== 'hidden' && !(b.closest('.abar') && !b.closest('.abar.on'))).length;
});

export const noHorizontalOverflow = page => page.evaluate(() => {
  const s = document.querySelector('#scroll');
  return s.scrollWidth <= s.clientWidth + 1 && document.documentElement.scrollWidth <= window.innerWidth + 1;
});
