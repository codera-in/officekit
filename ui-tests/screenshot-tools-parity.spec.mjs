import { mkdtemp, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, test } from '@playwright/test';
import { at, calls, clickAt, counted, fire, MEDIA, openEditor, openImage, png, shot, SHOT, start } from './screenshot-parity-kit.mjs';

// The Screenshot Editor's Copy text and Remove background tools, native drags and drops, and the capture bar's
// hand-offs, as the 1.0.190 window's browser specs asserted them (ledger:
// docs/parity/test-migration/browser-pdf-images-screenshots.md). The reader and Apple Vision are stood in for.
const hint = page => page.locator('#screenshot-dock-hint');
const BIG = png(800, 600);
const openBig = (page, name) => openImage(page, shot(name, BIG));
const rail = page => page.evaluate(() => [...document.querySelectorAll('#screenshot-toolbar > button, #screenshot-toolbar > details > summary')].map(node => node.id || node.getAttribute('aria-label')));

// ── Copy text (G) ──
const LINES = [
  { text: 'Invoice 2041', x: 40, y: 40, width: 300, height: 40 },
  { text: 'Due 15 January', x: 40, y: 120, width: 320, height: 40 },
  { text: 'Total 1,250.00', x: 40, y: 200, width: 340, height: 40 },
];
const READ = { text: LINES.map(line => line.text).join('\n'), lines: LINES, width: 800, height: 600, language: 'en', engine: 'vision' };
async function reader(page, reply = { status: 200, body: READ }) {
  const asked = [];
  await page.route('**/api/image-texts', async route => { asked.push(route.request().postDataBuffer()?.length || 0); await route.fulfill({ status: reply.status, contentType: 'application/json', body: JSON.stringify(reply.body) }); });
  return asked;
}
const copied = page => calls(page, 'result_copy_text').then(list => list.map(a => a.text));
const onLine = (page, index) => at(page, LINES[index].x + 10, LINES[index].y + LINES[index].height / 2);
const bar = page => page.locator('#screenshot-action-dock').evaluate(root => [...root.querySelectorAll('button')]
  .filter(b => b.getClientRects().length && getComputedStyle(b).visibility !== 'hidden' && !b.closest('[hidden]') && !b.matches('.link, [aria-haspopup="menu"]') && !b.closest('[role="menu"]')).map(b => b.textContent.trim()));

test('Copy text is the last rail tool; it reads the picture once, outlines the lines, adds its own main button and copies every line', async ({ page }) => {
  await start(page);
  const asked = await reader(page);
  await openBig(page, 'invoice.png');
  expect((await rail(page)).at(-1)).toBe('screenshot-tool-copy-text');
  const button = page.locator('#screenshot-tool-copy-text');
  await expect(button).toHaveAttribute('title', 'Copy text · G');
  await expect(button.locator('svg')).toBeVisible();
  expect(await bar(page)).toEqual(['Copy', 'Save']);
  await button.click();
  await expect(page.locator('#screenshot-text-summary')).toHaveText('3 lines · English');
  await expect(page.locator('#screenshot-text-hint')).toHaveText('Click lines or drag a box to choose · otherwise all text is copied');
  await expect(button).toHaveAttribute('aria-pressed', 'true');
  await expect(page.locator('#screenshot-text-overlay')).toBeVisible();
  expect(asked).toHaveLength(1);
  expect(asked[0]).toBeGreaterThan(100);
  expect(await bar(page)).toEqual(['Copy text', 'Copy', 'Save']);
  await expect(page.locator('#screenshot-copy-text-button')).toHaveClass(/primary/); // Save no longer steps down beside it: Gap 4 of the ledger
  await page.locator('#screenshot-copy-text-button').click();
  await expect.poll(() => copied(page)).toEqual([READ.text]);
});

test('Copy text: a click, a ⇧-click and ⌘C copy only the chosen lines, in reading order, and never edit the picture; Esc clears the choice, then leaves the tool', async ({ page }) => {
  await start(page);
  await reader(page);
  await openBig(page, 'invoice.png');
  await page.keyboard.press('g');
  await expect(page.locator('#screenshot-text-summary')).toHaveText('3 lines · English');
  const third = await onLine(page, 2), first = await onLine(page, 0);
  await page.mouse.click(third.x, third.y);
  await page.keyboard.down('Shift');
  await page.mouse.click(first.x, first.y);
  await page.keyboard.up('Shift');
  await expect(page.locator('#screenshot-copy-text-button')).toHaveText('Copy 2 lines');
  await expect(hint(page)).toHaveText('2 of 3 lines chosen');
  await page.keyboard.press('Meta+c');
  await expect.poll(() => copied(page)).toEqual(['Invoice 2041\nTotal 1,250.00']);
  await expect(page.locator('#screenshot-undo-button')).toBeDisabled();
  await page.keyboard.press('Escape');
  await expect(page.locator('#screenshot-copy-text-button')).toHaveText('Copy text');
  await expect(page.locator('#screenshot-tool-copy-text')).toHaveAttribute('aria-pressed', 'true');
  await page.keyboard.press('Escape');
  await expect(page.locator('#screenshot-tool-copy-text')).toHaveAttribute('aria-pressed', 'false');
  await expect(page.locator('#screenshot-text-actions')).toBeHidden();
  expect(await bar(page)).toEqual(['Copy', 'Save']);
});

test('Copy text: a dragged box chooses the lines it touches, and choosing another tool leaves Copy text', async ({ page }) => {
  await start(page);
  await reader(page);
  await openBig(page, 'invoice.png');
  await page.locator('#screenshot-tool-copy-text').click();
  await expect(page.locator('#screenshot-text-summary')).toHaveText('3 lines · English');
  const first = await onLine(page, 0), second = await onLine(page, 1);
  await page.mouse.move(first.x - 5, first.y - 5);
  await page.mouse.down();
  await page.mouse.move(second.x + 40, second.y + 5, { steps: 6 });
  await page.mouse.up();
  await expect(page.locator('#screenshot-copy-text-button')).toHaveText('Copy 2 lines');
  await page.locator('#screenshot-copy-text-button').click();
  await expect.poll(() => copied(page)).toEqual(['Invoice 2041\nDue 15 January']);
  await page.keyboard.press('a');
  await expect(page.locator('#screenshot-tool-arrow')).toHaveAttribute('aria-pressed', 'true');
  await expect(page.locator('#screenshot-tool-copy-text')).toHaveAttribute('aria-pressed', 'false');
  await expect(page.locator('#screenshot-text-overlay')).toBeHidden();
});

test('Copy text: when no reader is available the editor says so and leaves the tool', async ({ page }) => {
  await start(page);
  await reader(page, { status: 503, body: { detail: "Text reading isn't available on this Mac.", code: 'TEXT_READING_UNAVAILABLE' } });
  await openBig(page, 'invoice.png');
  await page.locator('#screenshot-tool-copy-text').click();
  await expect(hint(page)).toHaveText("Text reading isn't available on this Mac.");
  await expect(page.locator('#screenshot-tool-copy-text')).toHaveAttribute('aria-pressed', 'false');
  expect(await copied(page)).toEqual([]);
});

test('at the 1100 × 760 minimum window every rail tool, Copy text last, fits above the bar, and choosing it does not move the page', async ({ page }) => {
  await page.setViewportSize({ width: 1100, height: 760 });
  await start(page);
  await reader(page);
  await openBig(page, 'invoice.png');
  const fits = await page.evaluate(() => {
    const railBox = document.getElementById('screenshot-toolbar').getBoundingClientRect(), dock = document.getElementById('screenshot-action-dock').getBoundingClientRect();
    const tools = [...document.querySelectorAll('#screenshot-toolbar .screenshot-tool')].filter(tool => tool.getClientRects().length);
    return { count: tools.length, last: tools.at(-1).id, outside: tools.filter(tool => { const box = tool.getBoundingClientRect(); return box.bottom > railBox.bottom + 1 || box.bottom > dock.top + 1; }).map(tool => tool.id) };
  });
  expect(fits.count).toBeGreaterThanOrEqual(12);
  expect(fits.last).toBe('screenshot-tool-copy-text');
  expect(fits.outside).toEqual([]);
  const scrolled = () => page.evaluate(() => [...document.querySelectorAll('*')].reduce((sum, node) => sum + node.scrollTop, 0));
  const before = await scrolled();
  await page.locator('#screenshot-tool-copy-text').click();
  await expect(page.locator('#screenshot-text-summary')).toHaveText('3 lines · English');
  expect(await scrolled()).toBe(before);
  await expect(page.locator('#screenshot-tool-description')).toHaveText('Copy text');
  await expect(page.locator('#screenshot-toolbar [aria-pressed="true"]')).toHaveCount(1);
});

// ── Remove background (⇧R) ──
// An 8 × 6 map: the left half is subject 1, the right half subject 2, with background on the top and bottom rows.
// `whole` makes every cell subject 1, as Vision does with a screenshot of a window.
const labels = whole => Buffer.from(Array.from({ length: 48 }, (_, i) => { if (whole) return 1; const row = Math.floor(i / 8); return row === 0 || row === 5 ? 0 : i % 8 < 4 ? 1 : 2; })).toString('base64');
const vision = ({ subjects = [1, 2], available = true, fail = false, whole = false } = {}) => ({
  remove_background_status: available ? { available: true, reason: null } : { available: false, reason: 'Needs macOS 14' },
  remove_background_analyze: fail ? 'fn:() => { throw "No subject found. Try an image with a clear person, animal or object."; }' : { subjects, labelWidth: 8, labelHeight: 6, labels: labels(whole) },
  remove_background_apply: { image: png(640, 480).toString('base64'), width: 640, height: 480 }, // another size, so the cut-out can be told from the original
});
const side = async (page, fx) => { const box = await page.locator('#screenshot-canvas').boundingBox(); await page.mouse.click(box.x + box.width * fx, box.y + box.height * 0.5); };
const fileName = page => page.locator('#screenshot-file-name');
const size = page => page.locator('#screenshot-dimensions');

test('Remove background sits before Frame and Copy text at the end of the rail, the size of the other tools, and is off when this Mac cannot run it', async ({ page }) => {
  await start(page, { natives: vision({ available: false }) });
  await openBig(page, 'subject.png');
  expect((await rail(page)).slice(-3)).toEqual(['screenshot-tool-remove-bg', 'screenshot-tool-frame', 'screenshot-tool-copy-text']);
  const button = page.locator('#screenshot-tool-remove-bg');
  await expect(button).toBeDisabled();
  await expect(button).toHaveAttribute('aria-label', 'Remove background, unavailable: Needs macOS 14'); // the reason is not shown on hover any more (a gap the Node ledger holds)
  const size = async id => { const box = await page.locator(id).boundingBox(); return [Math.round(box.width), Math.round(box.height)]; };
  expect(await size('#screenshot-tool-remove-bg')).toEqual(await size('#screenshot-tool-frame'));
  await button.click({ force: true });
  expect((await calls(page, 'remove_background_analyze'))).toEqual([]);
});

test('Remove background without the desktop app is off and says it needs the app, instead of failing', async ({ page }) => {
  await start(page, { natives: vision() });
  await openEditor(page);
  // The tool asks the shell once, when the editor is built. Take the shell away and have it ask again.
  expect(await page.evaluate(async () => { const shell = window.__TAURI__; delete window.__TAURI__; try { await window.officekitScreenshotRemoveBackground.refreshAvailability(); return true; } finally { window.__TAURI__ = shell; } })).toBe(true);
  await page.locator('#screenshot-file-input').setInputFiles(shot('subject.png', BIG));
  await expect(page.locator('#screenshot-canvas')).toBeVisible();
  const button = page.locator('#screenshot-tool-remove-bg');
  await expect(button).toBeDisabled();
  await expect(button).toHaveAttribute('aria-label', 'Remove background, unavailable: Needs the OfficeKit app');
});

test('Remove background finds the subjects at once; a click keeps or drops one, the last one cannot be dropped, and the bar shows one button', async ({ page }) => {
  await start(page, { natives: vision() });
  await openBig(page, 'subject.png');
  const button = page.locator('#screenshot-tool-remove-bg');
  await expect(button).toBeEnabled();
  await button.click();
  await expect(hint(page)).toHaveText('2 subjects found, 2 kept · click a subject to keep or drop it');
  await expect(button).toHaveAttribute('aria-pressed', 'true');
  await expect(page.locator('#screenshot-strip-background')).toBeVisible();
  expect(await calls(page, 'remove_background_analyze')).toHaveLength(1);
  await expect(page.locator('#screenshot-rbg-apply')).toBeVisible();
  await expect(page.locator('#screenshot-copy-button')).toBeHidden();
  expect(await counted(page)).toEqual(['screenshot-rbg-apply']);
  await side(page, 0.25);
  await expect(hint(page)).toHaveText('2 subjects found, 1 kept · click a subject to keep or drop it');
  await side(page, 0.75);
  await expect(hint(page)).toHaveText('Keep at least one subject.');
  await side(page, 0.25);
  await expect(hint(page)).toHaveText('2 subjects found, 2 kept · click a subject to keep or drop it');
});

test('⇧R starts Remove background while a slider keeps the focus, but not from a text field or behind the shortcuts sheet, where Esc closes only the sheet', async ({ page }) => {
  await start(page, { natives: vision() });
  await openBig(page, 'subject.png');
  const button = page.locator('#screenshot-tool-remove-bg'), sheet = page.locator('#screenshot-shortcuts');
  await expect(button).toBeEnabled();
  const focus = type => page.evaluate(kind => { document.querySelector('#rbg-key-probe')?.remove(); const input = Object.assign(document.createElement('input'), { type: kind, id: 'rbg-key-probe' }); document.querySelector('#tab-screenshot').append(input); input.focus(); }, type);
  await focus('text');
  await page.keyboard.press('Shift+R');
  await expect(button).toHaveAttribute('aria-pressed', 'false');
  await focus('range');
  await page.keyboard.press('Shift+R');
  await expect(button).toHaveAttribute('aria-pressed', 'true');
  await expect(hint(page)).toContainText('2 subjects found');
  await page.keyboard.press('?');
  await expect(sheet).toBeVisible();
  await page.keyboard.press('Shift+R');
  await page.keyboard.press('Escape');
  await expect(sheet).toBeHidden();
  await expect(button).toHaveAttribute('aria-pressed', 'true');
});

test('Remove background replaces the picture as one step that Undo and Redo cross; the kept subject and White are what the Mac is asked for', async ({ page }) => {
  await start(page, { natives: vision() });
  await openBig(page, 'subject.png');
  await page.locator('#screenshot-tool-remove-bg').click();
  await expect(hint(page)).toContainText('2 subjects found');
  await side(page, 0.25);
  await page.locator('[data-rbg-fill="#FFFFFF"]').click();
  await expect(page.locator('[data-rbg-fill="#FFFFFF"]')).toHaveAttribute('aria-pressed', 'true');
  await page.locator('#screenshot-rbg-apply').click();
  await expect(hint(page)).toHaveText('Background removed · Undo brings it back');
  await expect(size(page)).toContainText('640 × 480');
  const [apply] = await calls(page, 'remove_background_apply');
  expect(apply.keep).toEqual([2]);
  expect(apply.background).toBe('#FFFFFF');
  const undo = page.locator('#screenshot-undo-button'), redo = page.locator('#screenshot-redo-button');
  await expect(undo).toBeEnabled();
  await expect(redo).toBeDisabled();
  await expect(page.locator('#screenshot-tool-remove-bg')).toHaveAttribute('aria-pressed', 'false');
  await expect(page.locator('#screenshot-copy-button')).toBeVisible();
  await undo.click();
  await expect(size(page)).toContainText('800 × 600');
  await expect(undo).toBeDisabled(); // it was the one step
  await redo.click();
  await expect(size(page)).toContainText('640 × 480');
});

test('Remove background: a color of your own is sent in capitals, with every subject kept', async ({ page }) => {
  await start(page, { natives: vision() });
  await openBig(page, 'subject.png');
  await page.locator('#screenshot-tool-remove-bg').click();
  await expect(hint(page)).toContainText('2 subjects found');
  await page.locator('[data-rbg-fill="custom"]').click();
  await page.locator('#screenshot-rbg-colour').fill('#1f6feb');
  await page.locator('#screenshot-rbg-apply').click();
  await expect(size(page)).toContainText('640 × 480');
  const [apply] = await calls(page, 'remove_background_apply');
  expect(apply.background).toBe('#1F6FEB');
  expect(apply.keep).toEqual([1, 2]);
});

test('Remove background: no subject is said in plain words and the picture and the tool stay as they were; one subject needs no choosing, ⇧R starts it and Esc cancels', async ({ page }) => {
  await start(page, { natives: vision({ fail: true }) });
  await openBig(page, 'subject.png');
  await page.locator('#screenshot-tool-remove-bg').click();
  await expect(hint(page)).toContainText('No subject found');
  await expect(page.locator('#screenshot-tool-remove-bg')).toHaveAttribute('aria-pressed', 'false');
  await expect(size(page)).toContainText('800 × 600');
  await expect(page.locator('#screenshot-undo-button')).toBeDisabled();
  // One subject.
  await page.evaluate(found => { window.__n.remove_background_analyze = found; }, vision({ subjects: [1] }).remove_background_analyze);
  await page.locator('#screenshot-canvas').focus();
  await page.keyboard.press('Shift+R');
  await expect(hint(page)).toHaveText('1 subject found · Remove background keeps it');
  await expect(page.locator('#screenshot-tool-remove-bg')).toHaveAttribute('aria-pressed', 'true');
  await page.keyboard.press('Escape');
  await expect(page.locator('#screenshot-tool-remove-bg')).toHaveAttribute('aria-pressed', 'false');
  await expect(page.locator('#screenshot-copy-button')).toBeVisible();
  await expect(size(page)).toContainText('800 × 600');
  expect(await calls(page, 'remove_background_apply')).toEqual([]);
});

test('Remove background on a screenshot (one subject covering it all) cuts nothing and opens Crop with Panel on', async ({ page }) => {
  await start(page, { natives: vision({ subjects: [1], whole: true }) });
  await openBig(page, 'subject.png');
  await page.locator('#screenshot-tool-remove-bg').click();
  await expect(hint(page)).toHaveText('This looks like a screenshot, not a photo · Panel is on: click the card or window to keep');
  await expect(page.locator('#screenshot-tool-remove-bg')).toHaveAttribute('aria-pressed', 'false');
  await expect(page.locator('#screenshot-strip-background')).toBeHidden();
  await expect(page.locator('#screenshot-strip-crop')).toBeVisible();
  await expect(page.locator('#screenshot-crop-panel')).toHaveAttribute('aria-pressed', 'true');
  await expect(page.locator('#screenshot-crop-panel-hint')).toBeVisible();
  expect(await calls(page, 'remove_background_apply')).toEqual([]);
  await expect(size(page)).toContainText('800 × 600');
});

// ── Native drags and drops (the shell takes file drags; a drop arrives as a file-intake selection) ──
const API = `http://127.0.0.1:${process.env.OFFICEKIT_UI_TEST_API_PORT || '19873'}`;
const GRANT = { authorization: `Bearer ${process.env.OFFICEKIT_UI_TEST_TOKEN}`, 'x-officekit-native-grant': process.env.OFFICEKIT_UI_TEST_NATIVE_GRANT_TOKEN };
const QUEUE = { file_intake_pending: 'fn:(a, w) => { const q = w.__queue || []; w.__queue = []; return q; }' };
async function dropped(page, request, path) {
  const made = await request.post(`${API}/api/file-selections`, { headers: GRANT, data: { paths: [path], access: 'read' } });
  expect(made.status()).toBe(201);
  const selection = { ...(await made.json()), intakeSource: 'drop' };
  await page.evaluate(sel => { window.__queue = [sel]; }, selection);
  await fire(page, 'tauri://drag-drop', {});
  await fire(page, 'officekit-file-intake', null);
}

test('a native drag of a picture over the empty editor lights the drop zone, a text file does not, and leaving clears it', async ({ page }) => {
  await start(page);
  await openEditor(page);
  const zone = page.locator('#screenshot-source-actions');
  await fire(page, 'tauri://drag-enter', { paths: ['/Users/someone/Desktop/shot.png'], position: { x: 1, y: 1 } });
  await expect(zone).toHaveAttribute('data-drop-active', 'true');
  await fire(page, 'tauri://drag-leave', {});
  await expect(zone).not.toHaveAttribute('data-drop-active');
  await fire(page, 'tauri://drag-enter', { paths: ['/Users/someone/Desktop/notes.txt'], position: { x: 1, y: 1 } });
  await expect(zone).not.toHaveAttribute('data-drop-active');
});

test('a real picture dropped from Finder on the empty editor opens in it, not in the tool choice; a dropped text file goes to the tool choice', async ({ page, request }) => {
  const dir = await realpath(await mkdtemp(join(tmpdir(), 'officekit-shotp-')));
  try {
    await writeFile(join(dir, 'native-drop.png'), SHOT);
    await writeFile(join(dir, 'native-drop-notes.txt'), 'not an image\n');
    await start(page, { natives: QUEUE });
    await openEditor(page);
    await fire(page, 'tauri://drag-enter', { paths: ['/x/native-drop.png'], position: { x: 1, y: 1 } });
    await dropped(page, request, join(dir, 'native-drop.png'));
    await expect(page.locator('#screenshot-canvas')).toBeVisible();
    await expect(fileName(page)).toHaveText('native-drop.png');
    await expect(page.locator('#screenshot-dimensions')).toContainText('120 × 80');
    await expect(page.locator('#v-intake')).toBeHidden();
    await expect(page.locator('#screenshot-source-actions')).not.toHaveAttribute('data-drop-active');
    // A text file is no picture: the tool choice takes it, and the editor keeps what it had.
    await dropped(page, request, join(dir, 'native-drop-notes.txt'));
    await expect(page.locator('#v-intake')).toBeVisible();
    await expect(page.locator('#v-intake')).toContainText('native-drop-notes.txt');
  } finally { await rm(dir, { recursive: true, force: true }); }
});

// ── The capture bar's hand-offs ──
test('a capture-bar edit in a build without the Image editor opens nothing and says the tool is not in this build', async ({ page }) => {
  await start(page, { tools: [MEDIA] });
  await fire(page, 'capture-bar-edit', { image: SHOT.toString('base64'), name: 'capture.png', mime: 'image/png', tool: 'crop' });
  await expect(page.locator('#toastt')).toHaveText('That tool is not available in this build.');
  await expect(page.locator('#tab-screenshot')).toHaveCount(0);
  await expect(page.locator('#v-tool')).toBeHidden();
});

test('a capture-bar edit whose picture cannot be decoded opens the editor, says why, and shows no picture', async ({ page }) => {
  await start(page);
  await fire(page, 'capture-bar-edit', { image: '***not base64***', name: 'capture.png', mime: 'image/png', tool: 'crop' });
  await expect(page.locator('#v-tool #tab-screenshot')).toBeVisible();
  await expect(page.locator('#screenshot-status')).toHaveText('The capture could not be opened.');
  await expect(page.locator('#screenshot-canvas')).toBeHidden();
  await expect(page.locator('#screenshot-source-actions')).toBeVisible();
});
