import { expect, test } from '@playwright/test';
import { openApp, serveCatalogue } from './catalogue-real.mjs';

// A Mac window, not a web page (found in the packaged app on macOS 27.3, 2026-12-23).
test('a stray drag selects nothing, and text can still be selected', async ({ page }) => {
  await serveCatalogue(page);
  const problems = await openApp(page, '/');
  await page.mouse.move(700, 620); await page.mouse.down(); await page.mouse.move(300, 200, { steps: 5 }); await page.mouse.up();
  expect(await page.evaluate(() => getSelection().toString())).toBe('');
  await page.evaluate(() => { document.querySelector('#v-start').innerHTML = '<p id="t" style="padding:40px;user-select:text;-webkit-user-select:text">A result a person wants to copy</p>'; });
  const box = await page.locator('#t').boundingBox();
  await page.mouse.move(box.x + 41, box.y + 50); await page.mouse.down(); await page.mouse.move(box.x + 160, box.y + 50, { steps: 5 }); await page.mouse.up();
  expect((await page.evaluate(() => getSelection().toString())).length).toBeGreaterThan(5);
  expect(problems || []).toEqual([]);
});

test('scroll bars that stay on screen are thin and take the colour of what is under them', async ({ page }) => {
  await serveCatalogue(page);
  await openApp(page, '/');
  await page.evaluate(() => document.documentElement.classList.add('bars'));
  const look = await page.evaluate(() => { const s = document.querySelector('#scroll'); return { bar: s.offsetWidth - s.clientWidth, side: s.scrollWidth <= s.clientWidth, hero: s.style.getPropertyValue('--hero-h') }; });
  expect(look.bar).toBeLessThanOrEqual(10);
  expect(look.side).toBe(true);
  expect(parseFloat(look.hero)).toBeGreaterThan(100);
  // The strip itself, in pixels: indigo beside the top, and it moves with the page.
  const strip = async () => { const box = await page.locator('#scroll').boundingBox();
    const shot = await page.screenshot({ clip: { x: box.x + box.width - 1, y: box.y + 4, width: 1, height: 1 }, scale: 'css' });
    return page.evaluate(async src => { const i = new Image(); i.src = src; await i.decode(); const c = document.createElement('canvas'); c.width = c.height = 1; const x = c.getContext('2d'); x.drawImage(i, 0, 0); return [...x.getImageData(0, 0, 1, 1).data].slice(0, 3); }, `data:image/png;base64,${shot.toString('base64')}`); };
  expect((await strip())[2]).toBeGreaterThan((await strip())[0] + 60);
  await page.evaluate(() => { const s = document.querySelector('#scroll'); document.querySelector('#v-start').style.minHeight = '3000px'; s.scrollTop = 1200; });
  await expect.poll(async () => { const [r, , b] = await strip(); return Math.abs(b - r); }).toBeLessThan(30);
});

test('the search puts a tool whose shown name matches first', async ({ page }) => {
  const tool = (id, name, category) => ({ id, name, category, tab: 'converter', desc: '', icon: 'fa-image' });
  const tools = [tool('image_batch', 'Batch Photo Processor', 'Images'), tool('image_exif_strip', 'Strip EXIF & GPS Metadata', 'Privacy & Security')];
  await serveCatalogue(page, { tools, search: () => [tools[0]] });
  await openApp(page, '/');
  await page.keyboard.press('Meta+k');
  await page.locator('#pin').fill('remove location');
  await expect(page.locator('#presults .res')).toHaveCount(2);
  await expect(page.locator('#presults .res').first()).toContainText('Remove location from photos');
});

test('a tool with the name that is typed comes before the settings that mention it', async ({ page }) => {
  const tools = [{ id: 'storage_analyzer', name: 'Storage Analyzer', category: 'Files', tab: 'converter', desc: '', icon: 'fa-hard-drive' }];
  await serveCatalogue(page, { tools, search: () => tools });
  await openApp(page, '/');
  await page.keyboard.press('Meta+k');
  for (const typed of ['storage', 'cleanup']) {
    await page.locator('#pin').fill(typed);
    await expect(page.locator('#presults .res').first()).toContainText('Clean up storage');
    await expect(page.locator('#presults .rlabel').first()).toHaveText('Tools');
    await expect(page.locator('#presults .rlabel', { hasText: 'Settings' })).toHaveCount(1);
  }
  // A setting asked for by its own name still leads.
  await page.locator('#pin').fill('theme');
  await expect(page.locator('#presults .rlabel').first()).toHaveText('Settings');
});

test('a press on the main button counts, also when the bar is drawn again before the release', async ({ page }) => {
  await serveCatalogue(page);
  await openApp(page, '/');
  await page.evaluate(() => { const bar = document.querySelector('#path'), b = document.querySelector('#b-act'); bar.hidden = false; document.querySelector('#abar').classList.add('on'); b.hidden = false; b.disabled = false; window.__presses = 0; b.addEventListener('click', () => { window.__presses += 1; }); });
  const label = await page.locator('#b-act > *').first().boundingBox();
  await page.mouse.move(label.x + 4, label.y + 6); await page.mouse.down();
  await page.evaluate(() => { document.querySelector('#b-act').innerHTML = '<span id="b-actl">Merge PDFs</span>'; });
  await page.mouse.up();
  expect(await page.evaluate(() => window.__presses)).toBe(1);
});
