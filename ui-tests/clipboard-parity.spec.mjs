import { expect, test } from '@playwright/test';
import { buttonCount } from './catalogue-real.mjs';
import { goTool } from './go-tool.mjs';
import { startSettings } from './settings-stub.mjs';

// What the parked 1.0.190 clipboard specs asserted and no live spec did (docs/parity/test-migration/
// browser-media-audio-dictation.md). The first test stubs the clipboard store; the second uses the real local service.
const API = `http://127.0.0.1:${process.env.OFFICEKIT_UI_TEST_API_PORT || '19873'}`;
const AUTH = { authorization: `Bearer ${process.env.OFFICEKIT_UI_TEST_TOKEN}` };
const tabs = page => page.locator('#v-tool .ttabs [role="tab"]');
const selected = page => tabs(page).evaluateAll(all => all.map(t => t.getAttribute('aria-selected')));

test('History, Snippets and Dictation are three tabs: one is chosen at a time, each shows its own list, and none counts as a button', async ({ page }) => {
  const store = route => { const p = new URL(route.request().url()).pathname.replace('/api/clipboard', '');
    return route.fulfill({ json: p === '/history' ? { clips: [{ id: 'c1', content_type: 'text', text_content: 'a copied line', source_app: 'Notes', created_at: Date.now() / 1000 - 60, pinned: 0 }], total: 1 }
      : p === '/folders' ? { folders: [{ id: 'default', name: 'General' }] } : { snippets: [{ id: 's1', title: 'Greeting', content: 'Hi there', folder_id: 'default', trigger_key: ';hi', shortcut_number: null }] } }); };
  await startSettings(page, { api: { '/api/clipboard/**': store } });
  await goTool(page, 'clipboard_manager');
  await expect(tabs(page)).toHaveText(['History', 'Snippets', 'Dictation']);
  expect(await selected(page)).toEqual(['true', 'false', 'false']);
  await expect(page.locator('#pg-clist .pg-crow')).toContainText(['a copied line']);
  expect(await buttonCount(page)).toBeLessThanOrEqual(3);
  const counted = await buttonCount(page);
  await tabs(page).nth(1).click();
  expect(await selected(page)).toEqual(['false', 'true', 'false']);
  await expect(page.locator('#pg-clist .pg-crow')).toContainText(['Greeting']);
  await expect(page.locator('#pg-clist')).not.toContainText('a copied line');
  await tabs(page).nth(2).click();
  expect(await selected(page)).toEqual(['false', 'false', 'true']);
  await expect(page.locator('#pg-clist')).not.toContainText('a copied line');
  await expect(page.locator('#pg-clist')).not.toContainText('Greeting');
  await tabs(page).nth(0).click();
  expect(await selected(page)).toEqual(['true', 'false', 'false']);
  await expect(page.locator('#pg-clist .pg-crow')).toContainText(['a copied line']);
  expect(await buttonCount(page)).toBe(counted);
});

test('real service: a clip is deleted from its preview, the preview goes back to empty, and the store no longer has it', async ({ page, request }) => {
  const text = `ui-test parity clip ${Date.now()}`;
  const made = await request.post(`${API}/api/clipboard/clips`, { data: { text_content: text, source_app: 'Playwright Test' }, headers: AUTH });
  expect(made.status()).toBe(200);
  await startSettings(page);
  await goTool(page, 'clipboard_manager');
  await page.locator('#pg-cq').fill(text);
  await expect(page.locator('#pg-clist .pg-crow')).toHaveCount(1);
  await expect(page.locator('#pg-insp .pg-ita')).toHaveValue(text);
  await expect(page.locator('#pg-insp [data-pgcdel]')).toHaveText('Delete');
  await page.locator('#pg-insp [data-pgcdel]').click();
  await expect(page.locator('#toastt')).toHaveText('Clip deleted');
  await expect(page.locator('#pg-insp')).toContainText('Select an item to preview');
  await expect(page.locator('#pg-clist')).not.toContainText(text);
  const left = await (await request.get(`${API}/api/clipboard/history?search=${encodeURIComponent(text)}&limit=100`, { headers: AUTH })).json();
  expect(left.clips.filter(c => c.text_content === text)).toEqual([]);
});
