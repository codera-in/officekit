import { goTool } from './go-tool.mjs';
import { expect } from '@playwright/test';
import { openApp, serveCatalogue } from './catalogue-real.mjs';
import { stubNativeLicense } from './license-state.mjs';

// Shared by the parity specs that ported 1.0.190's browser tests (developer-parity, data-parity, files-parity…): the
// shipped page on the real local API, with a native bridge that records what was copied and what was saved.
// `native` maps a command to the value it answers; `answer` changes one while the page is open.
export async function startReal(page, { lic = 'active', native = {}, storage = null } = {}) {
  await stubNativeLicense(page, lic);
  await page.addInitScript(([native, storage]) => {
    if (storage && !sessionStorage.getItem('parity-seeded')) { sessionStorage.setItem('parity-seeded', '1'); for (const [k, v] of Object.entries(storage)) localStorage.setItem(k, v); }
    const invoke = window.__TAURI__.core.invoke;
    window.__calls = []; window.__answers = native;
    window.__TAURI__.core.invoke = (command, args) => {
      if (command === 'officekit_api_token') return Promise.resolve('0123456789abcdef0123456789abcdef');
      if (command === 'officekit_api_origin') return Promise.resolve('http://127.0.0.1:8000');
      if (command === 'result_copy_text' || command === 'result_save' || Object.hasOwn(native, command)) {
        window.__calls.push({ command, args });
        if (Object.hasOwn(native, command)) return Promise.resolve(native[command]);
        return Promise.resolve(command === 'result_save' ? { state: 'saved', name: args.suggestedName } : null);
      }
      return invoke(command, args);
    };
  }, [native, storage]);
  await serveCatalogue(page, { tools: undefined });
  await page.unroute('**/api/tools/search**'); // the real catalogue, so every tool opens as it does in the app
  const posts = [];
  page.on('request', r => { if (r.method() !== 'GET' && r.url().includes('/api/')) posts.push({ path: new URL(r.url()).pathname, search: new URL(r.url()).search, body: (() => { try { return r.postDataJSON(); } catch { return r.postData(); } })() }); });
  const problems = await openApp(page);
  return { posts, problems };
}
export const open = async (page, id) => {
  await goTool(page, id);
  await expect(page.locator('#v-tool')).toBeVisible();
};
export const answer = (page, command, value) => page.evaluate(([c, v]) => { window.__answers[c] = v; }, [command, value]);
export const calls = (page, command) => page.evaluate(c => window.__calls.filter(x => x.command === c).map(x => x.args), command);
export const copied = async page => (await calls(page, 'result_copy_text')).map(a => a.text);
export const saved = async page => (await calls(page, 'result_save')).map(a => ({ name: a.suggestedName, text: Buffer.from(a.base64Data, 'base64').toString('utf8') }));
export const last = (posts, path) => posts.filter(p => p.path === path).pop()?.body;
