import { expect } from '@playwright/test';
import { openApp, rec, serveCatalogue } from './catalogue-real.mjs';

// A stubbed shell for the Settings specs (Phase F): license_state, the native settings commands and the local API.
// `native` maps a command to a value or a function (args, window) => value; `fail` names commands that reject.
const TOOLS = [rec('voice_transcription', 'Voice Transcription', 'Audio'), rec('loan_emi', 'Loan EMI', 'Calculators'), rec('storage_analyzer', 'Storage analyser', 'Storage'),
  rec('screenshot_editor', 'Screenshot Editor', 'Images'), rec('window_layouts', 'Window Layouts', 'System'), rec('clipboard_manager', 'Clipboard & Snippets Studio', 'Text')];
export async function startSettings(page, { lic = 'active', storage = {}, native = {}, api = {}, without = [] } = {}) {
  await page.addInitScript(([lic, storage, native]) => {
    if (!sessionStorage.getItem('seeded')) { for (const [k, v] of Object.entries(storage)) localStorage.setItem(k, v); sessionStorage.setItem('seeded', '1'); }
    Object.assign(window, { __lic: lic, __calls: [], __listeners: {}, __fail: {}, __n: native });
    // Exempt in src-tauri/src/license_gate.rs; the permission reads are Paid there, so a locked Mac is refused them here too.
    const FREE = ['officekit_quit', 'app_version'];
    const invoke = async (cmd, args) => {
      window.__calls.push({ command: cmd, args: args === undefined ? null : JSON.parse(JSON.stringify(args)) });
      if (cmd === 'license_state') return window.__lic;
      if (cmd === 'license_status') return { device_slots_used: 1, device_slots_allowed: 3 };
      if (cmd === 'file_intake_pending') return [];
      if (window.__lic !== 'active' && !FREE.includes(cmd)) throw 'license_required';
      if (window.__fail[cmd]) throw window.__fail[cmd];
      const v = window.__n[cmd];
      if (typeof v === 'string' && v.startsWith('fn:')) return (0, eval)(v.slice(3))(args, window);
      return v === undefined ? null : JSON.parse(JSON.stringify(v));
    };
    window.__TAURI__ = { core: { invoke }, event: { listen: async (n, fn) => { (window.__listeners[n] ||= []).push(fn); return () => {}; }, emit: async () => {} } };
  }, [lic, storage, native]);
  await serveCatalogue(page, { tools: TOOLS.filter(t => !without.includes(t.id)) });
  for (const [route, handler] of Object.entries(api)) await page.route(`**${route}`, handler);
  return openApp(page);
}
export async function openSettings(page, pane) {
  await page.locator('[data-nav="settings"]').click();
  await page.locator(`#v-settings [data-set="${pane}"]`).click();
  await expect(page.locator('#v-settings h1')).toBeVisible();
}
export const calls = (page, cmd) => page.evaluate(c => window.__calls.filter(x => x.command === c).map(x => x.args), cmd);
export const pane = page => page.locator('#v-settings .settings > div:last-child');
export const status = page => page.locator('#v-settings .sk-status');
