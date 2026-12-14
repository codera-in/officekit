import { expect, test } from '@playwright/test';

// Screenshot Editor: Crop › Panel and the Frame strip's Shadow switch (approved mock `screenshot-panel-crop`,
// 2026-12-13). Owner report: "Remove background" could not keep only the tweet of a screenshot, and the Shadow switch
// was squashed by the strip's 28 px input rule.

// An 800 × 600 screenshot: a dimmed page with rows of grey text and a black reply card with white text on it.
const CARD = { x: 200, y: 120, width: 420, height: 260 };
const API = `http://127.0.0.1:${process.env.OFFICEKIT_UI_TEST_API_PORT || '19873'}`;

const solidPng = async (page, { width, height }) => Buffer.from(await page.evaluate(([w, h]) => {
  const canvas = document.createElement('canvas');
  canvas.width = w; canvas.height = h;
  canvas.getContext('2d').fillRect(0, 0, w, h);
  return canvas.toDataURL('image/png').split(',')[1];
}, [width, height]), 'base64');

async function open(page, context) {
  await page.addInitScript(() => { try { localStorage.setItem('officekit.favorites.seeded.v1', '1'); } catch { /* storage blocked */ } });
  await context.route('**/*', async route => {
    const url = new URL(route.request().url());
    if (!url.pathname.startsWith('/api/')) return route.continue();
    // WebKit gives the proxy no body for a file upload, so the edit is stubbed with a card-sized image, as the
    // editor specs do. The engine's crop has its own Python tests.
    if (url.pathname === '/api/screenshot/edit') return route.fulfill({ status: 200, contentType: 'image/png', body: await solidPng(page, CARD) });
    const response = await route.fetch({ url: `${API}${url.pathname}${url.search}`, headers: { ...route.request().headers(), authorization: `Bearer ${process.env.OFFICEKIT_UI_TEST_TOKEN}` } });
    await route.fulfill({ response });
  });
  await page.goto('/');
  await page.waitForFunction(() => typeof switchTab === 'function');
  await page.evaluate(() => switchTab('screenshot'));
  await page.evaluate(async card => {
    const canvas = document.createElement('canvas');
    canvas.width = 800; canvas.height = 600;
    const context = canvas.getContext('2d');
    context.fillStyle = 'rgb(60, 70, 80)';
    context.fillRect(0, 0, 800, 600);
    context.fillStyle = 'rgb(120, 130, 140)';
    for (let y = 20; y < 600; y += 30) context.fillRect(20, y, 700, 8);
    context.fillStyle = '#000';
    context.beginPath();
    context.roundRect(card.x, card.y, card.width, card.height, 16);
    context.fill();
    context.fillStyle = '#e7e9ea';
    context.font = '18px sans-serif';
    context.fillText('Founders and SaaS builders', card.x + 30, card.y + 60);
    context.fillText('what are you building this weekend?', card.x + 30, card.y + 90);
    const blob = await new Promise(resolve => canvas.toBlob(resolve, 'image/png'));
    const transfer = new DataTransfer();
    transfer.items.add(new File([blob], 'tweet.png', { type: 'image/png' }));
    const input = document.getElementById('screenshot-file-input');
    input.files = transfer.files;
    input.dispatchEvent(new Event('change', { bubbles: true }));
  }, CARD);
  await expect(page.locator('#screenshot-file-name')).toHaveText('tweet.png');
}

const imagePoint = async (page, x, y) => {
  const box = await page.locator('#screenshot-canvas').boundingBox();
  return [box.x + x * box.width / 800, box.y + y * box.height / 600];
};

test('Crop › Panel: a click on the tweet proposes the card, Enter keeps only the card', async ({ page, context }) => {
  await open(page, context);
  await page.keyboard.press('c');
  await expect(page.locator('#screenshot-strip-crop')).toBeVisible();
  const auto = await page.locator('#screenshot-crop-auto').boundingBox();
  const panel = await page.locator('#screenshot-crop-panel').boundingBox();
  expect(panel.x).toBeGreaterThan(auto.x);
  expect(Math.round(panel.y)).toBe(Math.round(auto.y));
  await page.locator('#screenshot-crop-panel').click();
  await expect(page.locator('#screenshot-crop-panel')).toHaveAttribute('aria-pressed', 'true');
  await expect(page.locator('#screenshot-crop-panel-hint')).toHaveText('Click a card or window to crop to it');

  // The click lands on the card's text: the card is still found.
  const [x, y] = await imagePoint(page, CARD.x + 60, CARD.y + 55);
  await page.mouse.click(x, y);
  await expect(page.locator('#screenshot-dock-hint')).toHaveText(`Found the panel · ${CARD.width} × ${CARD.height} px · Enter applies`);
  expect(await page.evaluate(() => ({ ...officekitScreenshot.crop }))).toEqual(CARD);

  await page.locator('#screenshot-canvas').focus();
  await page.keyboard.press('Enter');
  await expect.poll(() => page.evaluate(() => [officekitScreenshot.width, officekitScreenshot.height])).toEqual([CARD.width, CARD.height]);
  expect(await page.evaluate(() => officekitScreenshot.operations.at(-1))).toEqual({ type: 'crop', ...CARD });
});

test('Crop › Panel: a click on the page says there is no separate panel and proposes nothing; a drag still crops', async ({ page, context }) => {
  await open(page, context);
  await page.keyboard.press('Shift+P');
  await expect(page.locator('#screenshot-crop-panel')).toHaveAttribute('aria-pressed', 'true');
  const [x, y] = await imagePoint(page, 100, 500);
  await page.mouse.click(x, y);
  await expect(page.locator('#screenshot-dock-hint')).toHaveText('No separate panel here · click inside a card, dialog or window');
  expect(await page.evaluate(() => officekitScreenshot.crop)).toBeNull();

  const [x1, y1] = await imagePoint(page, 50, 50);
  const [x2, y2] = await imagePoint(page, 300, 250);
  await page.mouse.move(x1, y1);
  await page.mouse.down();
  await page.mouse.move(x2, y2, { steps: 6 });
  await page.mouse.up();
  const crop = await page.evaluate(() => officekitScreenshot.crop);
  expect(crop.width).toBeGreaterThan(200);
  expect(crop).not.toEqual(CARD);
});

test('the Frame strip\'s Shadow switch keeps its own proportions on the 28 px line', async ({ page, context }) => {
  await open(page, context);
  await page.keyboard.press('f');
  const shadow = page.locator('#screenshot-frame-shadow');
  await expect(shadow).toBeVisible();
  const box = await shadow.boundingBox();
  expect(Math.round(box.height)).toBe(18);
  expect(box.width).toBeGreaterThan(box.height * 1.4);
  // Centred on the strip's line, like the segmented controls beside it.
  const padding = await page.locator('[data-frame-padding="M"]').boundingBox();
  expect(Math.abs((box.y + box.height / 2) - (padding.y + padding.height / 2))).toBeLessThanOrEqual(1.5);
  await shadow.click();
  await expect(shadow).not.toBeChecked();
});
