import { expect, test } from '@playwright/test';

// UI item 7 (approved 2026-12-04): one 42 px header row on every tool, three layout types, answer-first calculators.

const API = `http://127.0.0.1:${process.env.OFFICEKIT_UI_TEST_API_PORT || '19873'}`;

test.beforeEach(async ({ context, page }) => {
  await page.addInitScript(() => { try { localStorage.setItem('officekit.favorites.seeded.v1', '1'); } catch { /* storage blocked */ } });
  await context.route('**/*', async route => {
    const url = new URL(route.request().url());
    if (!url.pathname.startsWith('/api/')) return route.continue();
    const response = await route.fetch({ url: `${API}${url.pathname}${url.search}`, headers: { ...route.request().headers(), authorization: `Bearer ${process.env.OFFICEKIT_UI_TEST_TOKEN}` } });
    await route.fulfill({ response });
  });
  await page.goto('/');
  await page.waitForFunction(() => typeof switchTab === 'function');
});

const bar = page => page.locator('#ok-toolbar');
const open = (page, tab) => page.evaluate(name => switchTab(name), tab);
const counted = (page, scope) => page.locator(`${scope} button:visible:not(.ok-text-link):not([role="tab"]):not([aria-pressed]):not(.link)`).count();

test('a tool shows one 42 px header row: All tools, the name and an info mark that holds the description', async ({ page }) => {
  await open(page, 'password');
  await expect(bar(page)).toBeVisible();
  expect(Math.round((await bar(page).boundingBox()).height)).toBe(42);
  await expect(bar(page).getByRole('button', { name: 'All tools' })).toBeVisible();
  await expect(page.locator('#ok-toolbar-title')).toHaveText('Password & Passphrase Generator');
  // The description is in the info mark, shown on hover and focus, and read by VoiceOver.
  const info = page.locator('#ok-toolbar-info');
  await expect(info).toHaveAttribute('aria-label', /Create a random password/);
  await expect(page.locator('#ok-toolbar-tip')).toBeHidden();
  await info.hover();
  await expect(page.locator('#ok-toolbar-tip')).toBeVisible();
  await expect(page.locator('#ok-toolbar-tip')).toContainText('Create a random password');
  // The tool's own title, eyebrow and description are not drawn a second time (the heading stays for screen readers).
  const heading = page.locator('#password-heading');
  expect((await heading.boundingBox()).width).toBeLessThanOrEqual(1);
  // The sidebar lists the category too (redesign, 2026-12-19); this is the tool page's own eyebrow.
  await expect(page.locator('#app-main').getByText('Privacy & Security', { exact: true })).toHaveClass(/ok-title-source/);
});

test('All tools and Esc go back to Tools; Esc is left alone while typing', async ({ page }) => {
  await open(page, 'password');
  await bar(page).getByRole('button', { name: 'All tools' }).click();
  await expect(page.locator('#tab-tools')).toBeVisible();
  await open(page, 'password');
  await page.locator('#tab-password input[type="number"]').first().focus();
  await page.keyboard.press('Escape');
  await expect(page.locator('#tab-password')).toBeVisible();
  await page.locator('#tab-password input[type="number"]').first().blur();
  await page.keyboard.press('Escape');
  await expect(page.locator('#tab-tools')).toBeVisible();
});

test('pages that are not tools show no header row', async ({ page }) => {
  for (const tab of ['tools', 'activity', 'settings']) {
    await open(page, tab);
    await expect(bar(page)).toBeHidden();
  }
});

test('the Screenshot editor puts its file, Undo, Redo and zoom in the header row and fills the window', async ({ page }) => {
  await open(page, 'screenshot');
  await expect(page.locator('#ok-toolbar-title')).toHaveText('Image editor');
  await page.evaluate(async () => {
    const canvas = document.createElement('canvas');
    canvas.width = 2560; canvas.height = 1080;
    canvas.getContext('2d').fillRect(0, 0, 2560, 1080);
    const blob = await new Promise(resolve => canvas.toBlob(resolve, 'image/png'));
    const transfer = new DataTransfer();
    transfer.items.add(new File([blob], 'wide.png', { type: 'image/png' }));
    const input = document.getElementById('screenshot-file-input');
    input.files = transfer.files;
    input.dispatchEvent(new Event('change', { bubbles: true }));
  });
  await expect(page.locator('#screenshot-file-name')).toHaveText('wide.png');
  const layout = await page.evaluate(() => {
    const box = selector => document.querySelector(selector).getBoundingClientRect();
    const filebar = document.getElementById('screenshot-filebar');
    return {
      filebarInBar: document.getElementById('ok-toolbar-slot').contains(filebar),
      barHeight: Math.round(box('#ok-toolbar').height),
      stageLeft: Math.round(box('#screenshot-canvas-stage').left),
      stageRight: Math.round(box('#screenshot-canvas-stage').right),
      viewport: innerWidth,
      shellBorder: getComputedStyle(document.getElementById('screenshot-editor-shell')).borderTopWidth,
      mainPadding: getComputedStyle(document.getElementById('app-main')).paddingLeft,
    };
  });
  expect(layout.filebarInBar).toBe(true);
  expect(layout.barHeight).toBe(42);
  expect(layout.stageRight).toBe(layout.viewport);
  expect(layout.shellBorder).toBe('0px');
  expect(layout.mainPadding).toBe('0px');
  // "Capture bar settings", and "original untouched" / "on this device", are no longer in the page body.
  await expect(page.locator('#screenshot-source-actions')).toBeHidden();
  await expect(page.locator('#ok-toolbar-info')).toHaveAttribute('aria-label', /stays on this device/);
  await expect(page.locator('#screenshot-capture-bar-menu-link')).toHaveCount(1);
  // The bar keeps Copy and Save; Undo, Redo and Fit are icon controls in the header row (the editor is exempt from the limit).
  expect(await counted(page, '#screenshot-action-dock')).toBeLessThanOrEqual(3);
});

test('Screenshot editor: 34 px Undo and Redo with 20 px curved arrows, a 40 px tool rail with a clear selected tool and the tool in the dock status', async ({ page }) => {
  await open(page, 'screenshot');
  await page.evaluate(async () => {
    const canvas = document.createElement('canvas');
    canvas.width = 800; canvas.height = 600;
    canvas.getContext('2d').fillRect(0, 0, 800, 600);
    const blob = await new Promise(resolve => canvas.toBlob(resolve, 'image/png'));
    const transfer = new DataTransfer();
    transfer.items.add(new File([blob], 'small.png', { type: 'image/png' }));
    const input = document.getElementById('screenshot-file-input');
    input.files = transfer.files;
    input.dispatchEvent(new Event('change', { bubbles: true }));
  });
  await expect(page.locator('#screenshot-file-name')).toHaveText('small.png');
  const sizes = await page.evaluate(() => {
    const size = selector => { const node = document.querySelector(selector); const box = node.getBoundingClientRect(); return [Math.round(box.width), Math.round(box.height)]; };
    return {
      undo: size('#screenshot-undo-button'), redo: size('#screenshot-redo-button'),
      undoIcon: size('#screenshot-undo-button svg'), redoIcon: size('#screenshot-redo-button svg'),
      pen: size('#screenshot-tool-freehand'), penIcon: size('#screenshot-tool-freehand i'),
      fontAwesomeHistory: document.querySelectorAll('#screenshot-undo-button i, #screenshot-redo-button i').length,
    };
  });
  expect(sizes.undo).toEqual([34, 34]);
  expect(sizes.redo).toEqual([34, 34]);
  expect(sizes.undoIcon).toEqual([20, 20]);
  expect(sizes.redoIcon).toEqual([20, 20]);
  expect(sizes.fontAwesomeHistory).toBe(0);
  expect(sizes.pen).toEqual([40, 40]);
  expect(sizes.penIcon[0]).toBeGreaterThanOrEqual(20);
  // The selected tool is a filled accent button, and the dock names it with what it does.
  await expect(page.locator('#screenshot-dock-hint')).toHaveText('Select · click a mark to edit it');
  await page.locator('#screenshot-tool-arrow').click();
  await expect(page.locator('#screenshot-dock-hint')).toHaveText('Arrow · drag from tail to tip');
  const pressed = await page.locator('#screenshot-tool-arrow').evaluate(node => getComputedStyle(node).backgroundColor);
  const idle = await page.locator('#screenshot-tool-freehand').evaluate(node => getComputedStyle(node).backgroundColor);
  expect(pressed).not.toBe(idle);
  // Name and shortcut come from one styled tip, not a second native tooltip.
  await expect(page.locator('#screenshot-tool-arrow')).toHaveAttribute('data-tip', 'Arrow · A');
  await expect(page.locator('#screenshot-tool-arrow')).not.toHaveAttribute('title', /.+/);
});

test('PDF editor: Undo and Redo are 34 px with 20 px curved arrows', async ({ page }) => {
  await open(page, 'pdf-editor');
  await expect(page.locator('.ok-pdf-history button')).toHaveCount(2);
  // The toolbar appears once a PDF is open; show it here so the controls can be measured without a document.
  await page.evaluate(() => { document.querySelector('.ok-pdf-toolbar').hidden = false; });
  const sizes = await page.evaluate(() => [...document.querySelectorAll('.ok-pdf-history button')].map(button => {
    const box = button.getBoundingClientRect(), icon = button.querySelector('svg').getBoundingClientRect();
    return [Math.round(box.width), Math.round(box.height), Math.round(icon.width), Math.round(icon.height), button.getAttribute('aria-label')];
  }));
  expect(sizes).toEqual([[34, 34, 20, 20, 'Undo'], [34, 34, 20, 20, 'Redo']]);
});

test('EMI: inputs and the answer in a 300 px left column, the whole schedule in one scroll area with fixed headings', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await open(page, 'calculators');
  await page.evaluate(() => switchCalc('emi'));
  await expect(page.locator('#emi-result .ok-calc-answer__value')).toHaveText('$1,001.90');
  await expect(page.locator('#ok-toolbar-title')).toHaveText('Loan & mortgage EMI');
  // The title is said once: the card title and the subtitle are gone from the page.
  await expect(page.locator('#calc-card-title')).toBeHidden();
  const layout = await page.evaluate(() => {
    const form = document.getElementById('calc-form-emi').getBoundingClientRect();
    const input = document.getElementById('emi-principal').getBoundingClientRect();
    const scroll = document.querySelector('.ok-calc-schedule__scroll');
    const head = document.querySelector('.ok-calc-schedule thead th');
    return {
      formLeft: Math.round(form.left), inputWidth: Math.round(input.width),
      rows: document.querySelectorAll('.ok-calc-schedule tbody tr').length,
      scrolls: scroll.scrollHeight > scroll.clientHeight, headSticky: getComputedStyle(head).position,
      scrollTop: Math.round(scroll.getBoundingClientRect().top),
      scrollLeft: Math.round(scroll.getBoundingClientRect().left),
    };
  });
  expect(layout.inputWidth).toBeLessThanOrEqual(300);
  expect(layout.scrollLeft).toBeGreaterThan(layout.formLeft + 300);
  expect(layout.rows).toBe(60);
  expect(layout.scrolls).toBe(true);
  expect(layout.headSticky).toBe('sticky');
  // More than the old two rows are on screen at once.
  const visibleRows = await page.locator('.ok-calc-schedule tbody tr').evaluateAll(rows => rows.filter(row => { const box = row.getBoundingClientRect(); return box.bottom <= innerHeight && box.top >= 0; }).length);
  expect(visibleRows).toBeGreaterThanOrEqual(12);
  await expect(page.getByRole('button', { name: 'Save result', exact: true })).toBeVisible();
  expect(await page.locator('[data-officekit-docked]:visible button:visible, button[data-officekit-docked]:visible').count()).toBeLessThanOrEqual(2);
});

for (const [calc, answer] of [['simple-interest', '200.00'], ['vat', '200.00']]) {
  test(`${calc}: one big answer, no boxed cards, Copy only, nothing overflows at 900 px`, async ({ page }) => {
    await page.setViewportSize({ width: 900, height: 800 });
    await open(page, 'calculators');
    await page.evaluate(key => switchCalc(key), calc);
    const result = page.locator(`#calc-form-${calc} .ok-calc-answer`);
    await expect(result.locator('.ok-calc-answer__value')).toHaveText(answer);
    await expect(result.locator('.ok-calc-answer__formula')).not.toBeEmpty();
    // No boxed cards, and the method and footnote live in the header info, not in the page.
    await expect(page.locator(`#calc-form-${calc} .ok-calc-answer .border, #calc-form-${calc} .ok-calc-answer [class*="rounded"]`)).toHaveCount(0);
    await expect(page.locator(`#calc-form-${calc} > p[data-ok-info]`).first()).toBeHidden();
    await expect(page.locator('#ok-toolbar-tip')).not.toHaveText('');
    // The bar holds Copy and nothing else: one counted button.
    const docked = page.locator('[data-officekit-docked]:visible button:visible, button[data-officekit-docked]:visible');
    await expect(docked).toHaveCount(1);
    await expect(docked).toHaveText('Copy');
    await expect(page.getByRole('button', { name: 'Save result' })).toHaveCount(0);
    // Nothing is wider than the window, and no result text overflows its column.
    const overflow = await page.evaluate(() => ({
      page: document.documentElement.scrollWidth <= innerWidth,
      clipped: [...document.querySelectorAll('.ok-calc-answer *')].filter(node => node.scrollWidth > node.clientWidth + 1).length,
    }));
    expect(overflow.page).toBe(true);
    expect(overflow.clipped).toBe(0);
  });
}

test('Simple interest: the unit menu sits beside Duration and the answer repeats no input', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await open(page, 'calculators');
  await page.evaluate(() => switchCalc('simple-interest'));
  await expect(page.locator('#simple-result .ok-calc-answer__value')).toHaveText('200.00');
  const row = await page.evaluate(() => ({ time: document.getElementById('simple-time').getBoundingClientRect(), unit: document.getElementById('simple-unit').getBoundingClientRect() }));
  expect(Math.abs(row.time.top - row.unit.top)).toBeLessThan(4);
  expect(row.unit.left).toBeGreaterThan(row.time.left);
  await expect(page.locator('#simple-result .ok-calc-answer')).not.toContainText('Duration in years');
  await expect(page.locator('#simple-result .ok-calc-answer')).not.toContainText('Method');
  await page.locator('#ok-toolbar-info').focus();
  await expect(page.locator('#ok-toolbar-tip')).toContainText('Duration in years: 2');
  await expect(page.locator('#ok-toolbar-tip')).toContainText('half-up');
});

test('invalid input still shows the error where the answer would be', async ({ page }) => {
  await open(page, 'calculators');
  await page.evaluate(() => switchCalc('simple-interest'));
  await page.locator('#simple-principal').fill('-5');
  await expect(page.locator('#simple-result')).toContainText('Update the principal to continue.');
});

test('under 900 px the calculator columns stack', async ({ page }) => {
  await page.setViewportSize({ width: 880, height: 800 });
  await open(page, 'calculators');
  await page.evaluate(() => switchCalc('emi'));
  await expect(page.locator('#emi-result .ok-calc-answer__value')).toBeVisible();
  const stacked = await page.evaluate(() => {
    const input = document.getElementById('emi-principal').getBoundingClientRect();
    const scroll = document.querySelector('.ok-calc-schedule').getBoundingClientRect();
    return scroll.top > input.bottom && scroll.left <= input.left + 4;
  });
  expect(stacked).toBe(true);
});

test('form tools keep a centred column of at most 760 px', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await open(page, 'converter');
  const box = await page.locator('#tab-converter').boundingBox();
  expect(box.width).toBeLessThanOrEqual(760);
  // Centred in the work area beside the sidebar (redesign, 2026-12-19).
  const main = await page.locator('#app-main').boundingBox();
  expect(Math.abs(box.x + box.width / 2 - (main.x + main.width / 2))).toBeLessThan(40);
  await expect(page.locator('#ok-toolbar-title')).toHaveText('Convert a file');
});
