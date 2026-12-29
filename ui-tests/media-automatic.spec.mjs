import { goTool } from './go-tool.mjs';
import { expect, test } from '@playwright/test';
import { buttonCount, noHorizontalOverflow, openApp, rec, serveCatalogue } from './catalogue-real.mjs';

// Three things 1.0.190's Media Toolkit had that the redesigned page got back on 2026-12-25, each as its approved mock
// shows it (owner approval, 2026-12-25; mocks `media-clipboard-monitoring`, `media-finder-quick-action`,
// `media-open-result`): "Prepare every picture I copy", the Finder Quick Action's switch, and "After saving".
// The shipped page runs on a stubbed shell (the Mac's answers are the `mac` object below) and a stubbed media service.
const TOOLS = [rec('media_toolkit', 'Media Toolkit', 'Video & audio')];
const op = (id, formats, extra = {}) => ({ id, label: id, available: true, formats, reason: null, ...extra });
const CAPS = { version: 1, maxInputBytes: 67108864, maxBatchItems: 30, media: [
  { id: 'image', label: 'Images', operations: [op('image-optimize', ['jpeg', 'webp', 'png'], { label: 'Optimize image' }), op('image-strip-metadata', ['jpeg', 'png'])] },
  { id: 'video', label: 'Video', operations: [op('video-optimize', ['m4v', 'mov'])] },
  { id: 'pdf', label: 'PDF', operations: [op('pdf-lossless-compress', ['pdf'])] },
  { id: 'audio', label: 'Audio', operations: [op('audio-optimize', ['m4a', 'wav'])] },
] };
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64');
const uuid = n => `${String(n).repeat(8)}-${String(n).repeat(4)}-4${String(n).repeat(3)}-8${String(n).repeat(3)}-${String(n).repeat(12)}`;

// mac: what this Mac answers (see the stub below). stored: what localStorage holds before the app starts.
// selections: id → files; job(body) answers a job's status.
async function start(page, { mac = {}, stored = {}, selections = {}, job = null } = {}) {
  await page.addInitScript(([macState, keep]) => {
    for (const [key, value] of Object.entries(keep)) localStorage.setItem(key, value);
    const mac = window.__mac = { lic: 'active', rev: 7, revError: null, owns: false, picture: false, reads: 0, written: 0,
      finder: 'not-installed', finderError: null, finderInstallError: null, finderRemoveError: null,
      handoffs: { available: true, apps: {}, shortcuts: [] }, handoff: { state: 'handoff-requested' }, handoffError: null, ...macState };
    window.__calls = []; window.__listeners = {};
    window.__TAURI__ = {
      core: { invoke: async (cmd, args) => {
        window.__calls.push({ command: cmd, args: args === undefined ? null : JSON.parse(JSON.stringify(args)) });
        if (cmd === 'result_copy_image') { mac.written += 1; mac.rev += 1; return null; }
        if (cmd === 'license_state') return mac.lic;
        if (cmd === 'license_status') return { device_slots_used: 1, device_slots_allowed: 3 };
        if (cmd === 'result_save') return { state: 'saved', name: args.suggestedName };
        if (cmd === 'file_selection_open') return { id: 'sel1', displayNames: [], access: 'read' };
        if (cmd === 'file_intake_pending') return [];
        if (cmd === 'media_clipboard_hotkey_set_enabled') return args.enabled;
        if (cmd === 'capture_bar_owns_clipboard') return mac.owns;
        if (cmd === 'media_clipboard_revision') { if (mac.revError) throw mac.revError; return mac.rev; }
        if (cmd === 'media_finder_action_status') { if (mac.finderError) throw mac.finderError; return mac.finder; }
        if (cmd === 'media_finder_action_install') { if (mac.finderInstallError) throw mac.finderInstallError; mac.finder = 'installed'; return 'installed'; }
        if (cmd === 'media_finder_action_remove') { if (mac.finderRemoveError) throw mac.finderRemoveError; mac.finder = 'not-installed'; return 'not-installed'; }
        if (cmd === 'media_handoff_capabilities') return mac.handoffs;
        if (cmd === 'media_handoff_open') { if (mac.handoffError) throw mac.handoffError; return { destination: args.destination, savedName: args.suggestedName, ...mac.handoff }; }
        return null;
      } },
      event: { listen: async (name, fn) => { window.__listeners[name] = fn; return () => {}; }, emit: async () => {} },
      // The clipboard as the shell gives it: a 2 × 2 picture when one was copied; writing one counts as a change.
      clipboardManager: {
        readImage: async () => { mac.reads += 1; if (!mac.picture) throw Error('The clipboard holds no image.'); return { size: async () => ({ width: 2, height: 2 }), rgba: async () => new Uint8Array(16).fill(200), close: async () => {} }; },
      },
      image: { Image: { new: async () => ({ close: async () => {} }) } },
    };
  }, [mac, stored]);
  await serveCatalogue(page, { tools: TOOLS });
  const sent = [];
  for (const [path, json] of [['media-folder-watches', []], ['media-operation-defaults', {}], ['media-pipelines', []], ['media-preset-zones', []], ['media-pipeline-triggers', {}]]) await page.route(`**/api/${path}`, route => route.fulfill({ json }));
  await page.route('**/api/media-capabilities', route => route.fulfill({ json: CAPS }));
  await page.route('**/api/media-image-stagings', route => route.fulfill({ status: 201, json: { stagingId: 'st1' } }));
  await page.route('**/api/media-artifacts/**', route => route.fulfill({ contentType: 'image/png', body: PNG }));
  await page.route('**/api/file-selections/**', route => {
    const req = route.request(), id = new URL(req.url()).pathname.split('/')[3];
    if (req.method() === 'DELETE') return route.fulfill({ status: 204 });
    return route.fulfill({ json: { id, files: selections[id] || [], offset: 0, hasMore: false } });
  });
  await page.route('**/api/media-previews/**', route => route.fulfill({ status: 415, json: { detail: 'No preview is available for this file type.' } }));
  await page.route('**/api/media-jobs**', route => {
    const req = route.request();
    if (req.method() === 'POST') { sent.push(req.postDataJSON()); return route.fulfill({ status: 202, json: { id: `job${sent.length}` } }); }
    return route.fulfill({ json: job ? job(sent.at(-1)) : { id: 'job', state: 'ready', phase: 'Complete', progress: 1, total: 1, items: [{ state: 'ready', artifactId: uuid(1), outputName: 'pasted-screenshot_prepared.png', name: 'pasted-screenshot.png' }] } });
  });
  const problems = await openApp(page);
  return { sent, problems };
}
const open = async page => { await goTool(page, 'media_toolkit'); await expect(page.locator('#v-tool .mt')).toBeVisible(); };
const automatic = async page => { await open(page); await page.getByRole('tab', { name: 'Automatic' }).click(); await expect(page.locator('#v-tool .mt-ac').first()).toBeVisible(); };
const tool = page => page.locator('#v-tool');
const status = page => page.locator('#status');
const toast = page => page.locator('#toast.on');
const mac = (page, change) => page.evaluate(c => Object.assign(window.__mac, c), change || {});
const calls = (page, cmd) => page.evaluate(c => window.__calls.filter(x => x.command === c).map(x => x.args), cmd);
const stored = (page, key) => page.evaluate(k => localStorage.getItem(k), key);
const card = (page, heading) => tool(page).locator('.mt-ac', { has: page.getByRole('heading', { name: heading }) });
// What every state of these pages must keep: at most three buttons, and nothing wider than the window.
const tidy = async (page, buttons) => { expect(await buttonCount(page)).toBe(buttons); expect(await noHorizontalOverflow(page)).toBe(true); };

/* ── Prepare every picture I copy ── */
const MON_KEY = 'officekit.media.clipboardAutomation';
const USUAL = 'Each copied picture is replaced by the prepared one, ready to paste. Text is never read. Works while OfficeKit is open.';
const copied = page => card(page, 'The picture you just copied');
const monitorRow = page => copied(page).locator('.mt-wrow', { hasText: 'Prepare every picture I copy' });
const monitorSwitch = page => page.getByRole('switch', { name: 'Prepare every picture I copy' });
const skipLink = page => monitorRow(page).getByRole('button', { name: 'Skip the next picture' });
const copyPicture = page => page.evaluate(() => { window.__mac.picture = true; window.__mac.rev += 1; });
const copyText = page => page.evaluate(() => { window.__mac.picture = false; window.__mac.rev += 1; });

test('copied pictures: the switch is under ⌃⇧C and off as it starts, with no skip link, and nothing is asked of the Mac', async ({ page }) => {
  await start(page);
  await automatic(page);
  await expect(copied(page).locator('.mt-wrow b')).toHaveText(['Press ⌃⇧C to prepare it', 'Prepare every picture I copy']);
  await expect(monitorRow(page).locator('.fn span')).toHaveText(USUAL);
  await expect(monitorSwitch(page)).toHaveAttribute('aria-checked', 'false');
  await expect(skipLink(page)).toHaveCount(0);
  await expect(copied(page).getByLabel('What ⌃⇧C does')).toHaveCount(1);
  await tidy(page, 1);
  await copyPicture(page);
  await page.waitForTimeout(1800); // two looks' worth
  expect(await calls(page, 'media_clipboard_revision')).toEqual([]);
  expect(await calls(page, 'capture_bar_owns_clipboard')).toEqual([]);
  expect((await mac(page)).reads).toBe(0);
  expect(await stored(page, MON_KEY)).toBeNull();
});

test('copied pictures: turned on from the keyboard it is said once and kept on this Mac; a copied picture is prepared, put back and said in a toast, once', async ({ page }) => {
  const { sent } = await start(page);
  await automatic(page);
  await monitorSwitch(page).focus();
  await page.keyboard.press('Space');
  await expect(status(page)).toHaveText('Watching for copied pictures. Copied text is never read.');
  await expect(monitorSwitch(page)).toHaveAttribute('aria-checked', 'true');
  await expect(skipLink(page)).toBeVisible();
  await expect(monitorRow(page).locator('.fn span')).toHaveText(`${USUAL} Skip the next picture`);
  expect(await stored(page, MON_KEY)).toBe('true');
  await tidy(page, 1);
  await copyText(page);
  await page.waitForTimeout(1800);
  expect(sent).toEqual([]);
  await expect(toast(page)).toHaveCount(0);

  await copyPicture(page);
  await expect(toast(page)).toHaveText(/^Copied picture prepared · .+ → .+\. Ready to paste\.$/);
  expect(sent).toEqual([{ items: [{ source: { kind: 'staged-image', stagingId: 'st1' }, operations: [{ operationId: 'image-optimize', options: { quality: 82, preserveMetadata: false } }] }] }]);
  expect((await mac(page)).written).toBe(1);
  await tidy(page, 1);
  await page.waitForTimeout(1800);
  expect(sent).toHaveLength(1); // the picture it wrote is not prepared again

  // Off again: said once, kept, and the Mac is no longer asked.
  await monitorSwitch(page).click();
  await expect(status(page)).toHaveText('Copied pictures are no longer watched.');
  await expect(skipLink(page)).toHaveCount(0);
  expect(await stored(page, MON_KEY)).toBe('false');
  const asked = (await calls(page, 'media_clipboard_revision')).length;
  await copyPicture(page);
  await page.waitForTimeout(1800);
  expect((await calls(page, 'media_clipboard_revision')).length).toBe(asked);
  expect(sent).toHaveLength(1);
});

test('copied pictures: “Skip the next picture” is reached by keyboard, leaves one picture as it is, and then the usual line is back', async ({ page }) => {
  const { sent } = await start(page, { stored: { [MON_KEY]: 'true' } });
  await automatic(page);
  await expect(skipLink(page)).toBeVisible();
  await page.waitForTimeout(1000); // the first look notes where the clipboard is
  await skipLink(page).focus();
  await page.keyboard.press('Enter');
  await expect(monitorRow(page).locator('.fn span')).toHaveText('The next picture you copy is left as it is. After that one, pictures are prepared again.');
  await expect(skipLink(page)).toHaveCount(0);
  await expect(monitorSwitch(page)).toHaveAttribute('aria-checked', 'true');
  await tidy(page, 1);
  await copyPicture(page);
  await expect(skipLink(page)).toBeVisible();
  expect(sent).toEqual([]);
  await copyPicture(page);
  await expect(toast(page)).toHaveText(/^Copied picture prepared/);
  expect(sent).toHaveLength(1);
});

test('copied pictures: while the capture bar takes copied pictures the row says it is waiting, the switch stays on and the clipboard is not read', async ({ page }) => {
  const { sent } = await start(page, { stored: { [MON_KEY]: 'true' }, mac: { owns: true } });
  await automatic(page);
  await expect(monitorRow(page).locator('.fn span')).toHaveText('Waiting: copied pictures go to the capture bar while it is on.');
  await expect(monitorSwitch(page)).toHaveAttribute('aria-checked', 'true');
  await tidy(page, 1);
  await copyPicture(page);
  await page.waitForTimeout(1800);
  expect((await mac(page)).reads).toBe(0);
  expect(await calls(page, 'media_clipboard_revision')).toEqual([]);
  await mac(page, { owns: false });
  await expect(skipLink(page)).toBeVisible();
  await page.waitForTimeout(1800);
  expect(sent).toEqual([]); // what the capture bar took is not prepared afterwards
});

test('copied pictures: a Mac that cannot report clipboard changes leaves the switch off, says why in the row and shows the alert with Report bug', async ({ page }) => {
  await start(page, { mac: { revError: 'Clipboard automation is supported on macOS in this build.' } });
  await automatic(page);
  await monitorSwitch(page).click();
  await expect(monitorRow(page).locator('.fi-bad')).toHaveText('This Mac did not let OfficeKit see when the clipboard changes.');
  await expect(monitorSwitch(page)).toHaveAttribute('aria-checked', 'false');
  await expect(toast(page)).toHaveText('Copied pictures can’t be watched on this Mac. Report bug');
  await expect(status(page)).toHaveText('');
  expect(await stored(page, MON_KEY)).toBe('false');
  await tidy(page, 1);
});

test('copied pictures: a switch left on works from any page once the licence is active, and without a key the switch asks for one and nothing is read', async ({ page }) => {
  const { sent } = await start(page, { stored: { [MON_KEY]: 'true' } });
  await page.waitForTimeout(1300); // the licence is known and the first look has been taken, on Home
  await copyPicture(page);
  await expect(toast(page)).toHaveText(/^Copied picture prepared/);
  expect(sent).toHaveLength(1);

  const locked = await page.context().newPage();
  await start(locked, { stored: { [MON_KEY]: 'true' }, mac: { lic: 'locked' } });
  await copyPicture(locked);
  await locked.waitForTimeout(1800);
  expect(await calls(locked, 'media_clipboard_revision')).toEqual([]);
  expect((await mac(locked)).reads).toBe(0);
  await locked.evaluate(key => localStorage.setItem(key, 'false'), MON_KEY);
  await automatic(locked);
  await monitorSwitch(locked).click();
  await expect(locked.getByRole('heading', { name: 'Activate OfficeKit' })).toBeVisible();
  expect(await stored(locked, MON_KEY)).toBe('false');
  expect(await calls(locked, 'media_clipboard_revision')).toEqual([]);
});

/* ── In Finder's right-click menu ── */
const finderCard = page => card(page, 'In Finder’s right-click menu');
const finderSwitch = page => page.getByRole('switch', { name: 'Optimize Image with OfficeKit in Finder' });
const FINDER_LINE = 'Select pictures in Finder, right-click and choose Quick Actions. A smaller, numbered copy is saved beside each one.';
const finderAsked = async page => (await page.evaluate(() => window.__calls.map(x => x.command).filter(c => c.startsWith('media_finder_action'))));

test('Finder: the card follows the copied picture, reads its state when the tab opens, and the switch is off when the Quick Action is not in Finder', async ({ page }) => {
  await start(page);
  await open(page);
  expect(await finderAsked(page)).toEqual([]); // not before the tab is opened
  await page.getByRole('tab', { name: 'Automatic' }).click();
  await expect(finderSwitch(page)).toHaveAttribute('aria-checked', 'false');
  await expect(finderSwitch(page)).not.toHaveAttribute('aria-disabled', 'true');
  await expect(finderCard(page).locator('.mt-wrow b')).toHaveText('Optimize Image with OfficeKit');
  await expect(finderCard(page).locator('.fn span')).toHaveText(FINDER_LINE);
  const headings = await tool(page).locator('.mt-ac h2').allTextContents();
  expect(headings.indexOf('In Finder’s right-click menu')).toBe(headings.indexOf('The picture you just copied') + 1);
  expect(await finderAsked(page)).toEqual(['media_finder_action_status']);
  await expect(finderCard(page).locator('.btn, button')).toHaveCount(0); // no Refresh, no Install, no Remove
  await expect(status(page)).toHaveText('');
  await tidy(page, 1);
});

test('Finder: turned on from the keyboard the Quick Action is added and said once; turned off it is removed and said once', async ({ page }) => {
  await start(page);
  await automatic(page);
  await expect(finderSwitch(page)).not.toHaveAttribute('aria-disabled', 'true');
  await finderSwitch(page).focus();
  await page.keyboard.press('Space');
  await expect(status(page)).toHaveText('Added to Finder. Right-click a picture, then Quick Actions › Optimize Image with OfficeKit.');
  await expect(status(page)).toHaveClass(/\bok\b/);
  await expect(finderSwitch(page)).toHaveAttribute('aria-checked', 'true');
  expect(await finderAsked(page)).toEqual(['media_finder_action_status', 'media_finder_action_install', 'media_finder_action_status']);
  await tidy(page, 1);

  await finderSwitch(page).focus();
  await page.keyboard.press('Enter');
  await expect(status(page)).toHaveText('Removed from Finder. Your pictures and their copies stay where they are.');
  await expect(status(page)).not.toHaveClass(/\bok\b/);
  await expect(finderSwitch(page)).toHaveAttribute('aria-checked', 'false');
  expect((await finderAsked(page)).slice(3)).toEqual(['media_finder_action_remove', 'media_finder_action_status']);
  await expect(toast(page)).toHaveCount(0);
  await tidy(page, 1);
});

test('Finder: a Quick Action that is already there shows the switch on and says nothing', async ({ page }) => {
  await start(page, { mac: { finder: 'installed' } });
  await automatic(page);
  await expect(finderSwitch(page)).toHaveAttribute('aria-checked', 'true');
  await expect(finderCard(page).locator('.fn span')).toHaveText(FINDER_LINE);
  await expect(status(page)).toHaveText('');
  await tidy(page, 1);
});

test('Finder: another Quick Action with this name dims the switch and says so in the row, and pressing it installs nothing', async ({ page }) => {
  await start(page, { mac: { finderError: 'A different Finder Quick Action already uses the OfficeKit name' } });
  await automatic(page);
  await expect(finderCard(page).locator('.fi-bad')).toHaveText('Finder already has a different Quick Action with this name. OfficeKit will not replace one it did not add; remove it in Finder first.');
  await expect(finderSwitch(page)).toHaveAttribute('aria-disabled', 'true');
  await expect(finderSwitch(page)).toHaveAttribute('aria-checked', 'false');
  await expect(toast(page)).toHaveCount(0);
  await finderSwitch(page).click({ force: true });
  await page.waitForTimeout(300);
  expect(await finderAsked(page)).toEqual(['media_finder_action_status']);
  await tidy(page, 1);
});

test('Finder: when turning it on fails the switch goes back, the row says why, the alert has Report bug, and the next try clears the line', async ({ page }) => {
  await start(page, { mac: { finderInstallError: 'The Finder Quick Action could not be installed' } });
  await automatic(page);
  await expect(finderSwitch(page)).not.toHaveAttribute('aria-disabled', 'true');
  await finderSwitch(page).click();
  await expect(finderCard(page).locator('.fi-bad')).toHaveText('It could not be added to Finder. Turn it on to try again.');
  await expect(finderSwitch(page)).toHaveAttribute('aria-checked', 'false');
  await expect(finderSwitch(page)).not.toHaveAttribute('aria-disabled', 'true');
  await expect(toast(page)).toHaveText('The Finder Quick Action could not be installed. Report bug');  await expect(status(page)).toHaveText('');
  await tidy(page, 1);

  await mac(page, { finderInstallError: null });
  await finderSwitch(page).click();
  await expect(finderSwitch(page)).toHaveAttribute('aria-checked', 'true');
  await expect(finderCard(page).locator('.fi-bad')).toHaveCount(0);
  await expect(finderCard(page).locator('.fn span')).toHaveText(FINDER_LINE);
});

test('Finder: without a key nothing is asked of Finder and the switch asks for a key first', async ({ page }) => {
  await start(page, { mac: { lic: 'locked' } });
  await automatic(page);
  await expect(finderSwitch(page)).toHaveAttribute('aria-checked', 'false');
  await finderSwitch(page).click();
  await expect(page.getByRole('heading', { name: 'Activate OfficeKit' })).toBeVisible();
  expect(await finderAsked(page)).toEqual([]);
});

/* ── After saving ── */
const AFTER_KEY = 'officekit.media.afterSaving';
const LONG = 'Add to this week’s notes, then file it in the shared team folder';
const SOME = { available: true, apps: { dropshare: true, yoink: true, dockside: false, dropover: true, atoll: false }, shortcuts: ['Resize for web', LONG] };
const FILES = { sel1: [{ id: 'f1', name: 'team-photo.png', size_bytes: 2400000 }, { id: 'f2', name: 'banner.png', size_bytes: 1800000 }] };
const ready = (fileId, name, n) => ({ fileId, name, state: 'ready', artifactId: uuid(n), outputName: name.replace(/\.\w+$/, '_prepared.webp'), inputBytes: 2400000, outputBytes: 610000, attributes: {}, errorCode: null });
const both = () => ({ id: 'job', state: 'ready', phase: 'Complete', progress: 2, total: 2, items: [ready('f1', 'team-photo.png', 1), ready('f2', 'banner.png', 2)] });
// A finished job of two pictures on Prepare.
async function finished(page, options = {}) {
  const made = await start(page, { selections: FILES, job: both, ...options });
  await open(page);
  await page.locator('#v-tool [data-fi="choose"]').click();
  await expect(page.locator('#v-tool .mt-strip')).toBeVisible();
  await page.locator('#b-act').click();
  await expect(done(page)).toBeVisible();
  return made;
}
const done = page => tool(page).locator('.mt-done');
const row = (page, name) => done(page).locator('.rlist .li', { hasText: name });
const menu = page => done(page).getByLabel('After saving');
const handoffs = page => calls(page, 'media_handoff_open');
const HINT = 'To send a saved copy straight on, make a Shortcut in the Shortcuts app, or install Yoink, Dropover, Dockside, Atoll or Dropshare.';

test('after saving: the result card has one menu for the batch that starts on “Do nothing more”, lists this Mac’s apps then its Shortcuts, and rows only have Save', async ({ page }) => {
  await finished(page, { mac: { handoffs: SOME } });
  await expect(menu(page)).toHaveValue('');
  await expect(menu(page).locator('option')).toHaveText(['Do nothing more', 'Add to Yoink', 'Add to Dropover', 'Upload with Dropshare…', 'Run Shortcut: Resize for web', `Run Shortcut: ${LONG}`]);
  await expect(menu(page).locator('optgroup')).toHaveCount(2);
  await expect(done(page).locator('select')).toHaveCount(1);
  await expect(done(page).locator('.row-act')).toHaveText(['Save', 'Save']);
  await expect(page.locator('#b-act')).toContainText('Download 2 images');
  expect(await calls(page, 'media_handoff_capabilities')).toHaveLength(1); // read once, when the page opened
  // The menu is under the files and above the links.
  const [list, step, links] = await Promise.all([done(page).locator('.rlist'), done(page).locator('.mt-step'), done(page).locator('[data-fi="again"]')].map(l => l.boundingBox()));
  expect(step.y).toBeGreaterThan(list.y + list.height - 1); expect(links.y).toBeGreaterThan(step.y + step.height - 1);
  await tidy(page, 1);
});

test('after saving: with an app chosen from the keyboard each file gets “Save and continue” left of Save; it saves, hands the copy on, says it once, and Save still only saves', async ({ page }) => {
  await finished(page, { mac: { handoffs: SOME } });
  await menu(page).focus();
  await menu(page).selectOption('yoink');
  await expect(done(page).locator('.row-act')).toHaveText(['Save and continue', 'Save', 'Save and continue', 'Save']);
  const go = row(page, 'team-photo_prepared.webp').getByRole('button', { name: 'Save and continue' }), save = row(page, 'team-photo_prepared.webp').getByRole('button', { name: 'Save', exact: true });
  expect((await go.boundingBox()).x).toBeLessThan((await save.boundingBox()).x);
  expect(await stored(page, AFTER_KEY)).toBe('yoink');
  await tidy(page, 1);

  await go.focus();
  await page.keyboard.press('Enter');
  await expect(status(page)).toHaveText('Saved team-photo_prepared.webp and passed it to Yoink.');
  await expect(status(page)).toHaveClass(/\bok\b/);
  expect(await handoffs(page)).toEqual([{ artifactId: uuid(1), suggestedName: 'team-photo_prepared.webp', destination: 'yoink', shortcutName: null }]);
  await expect(row(page, 'team-photo_prepared.webp').locator('.chip-ok')).toHaveText('Saved');
  await expect(row(page, 'team-photo_prepared.webp').locator('.row-act')).toHaveCount(0);
  await expect(page.locator('#b-act')).toContainText('Download image'); // only the file not saved yet
  await expect(toast(page)).toHaveCount(0);
  await expect(menu(page)).toHaveValue('yoink');
  await tidy(page, 1);

  // Save, and the bar's Download, still only save.
  await row(page, 'banner_prepared.webp').getByRole('button', { name: 'Save', exact: true }).click();
  await expect(row(page, 'banner_prepared.webp').locator('.chip-ok')).toHaveText('Saved');
  expect(await handoffs(page)).toHaveLength(1);
  expect((await calls(page, 'result_save')).map(x => x.suggestedName)).toEqual(['banner_prepared.webp']);
});

test('after saving: the choice is remembered on this Mac, and a Shortcut with a long name does not widen the page or the rows', async ({ page }) => {
  await finished(page, { mac: { handoffs: SOME }, stored: { [AFTER_KEY]: `shortcut:${LONG}` } });
  await expect(menu(page)).toHaveValue(`shortcut:${LONG}`);
  await expect(done(page).locator('.row-act')).toHaveText(['Save and continue', 'Save', 'Save and continue', 'Save']);
  const box = await menu(page).boundingBox(), cardBox = await done(page).boundingBox();
  expect(box.x + box.width).toBeLessThanOrEqual(cardBox.x + cardBox.width);  await tidy(page, 1);
  await page.locator('#b-act').click(); // Download saves both and hands nothing on
  await expect(done(page).locator('.chip-ok')).toHaveCount(2);
  expect(await handoffs(page)).toEqual([]);

  // Back on “Do nothing more”, the rows have Save only, and that is remembered too.
  const again = await page.context().newPage();
  await finished(again, { mac: { handoffs: SOME }, stored: { [AFTER_KEY]: 'dropover' } });
  await expect(menu(again)).toHaveValue('dropover');
  await menu(again).selectOption('');
  await expect(done(again).locator('.row-act')).toHaveText(['Save', 'Save']);
  expect(await stored(again, AFTER_KEY)).toBe('');
});

test('after saving: a cancelled save says so and hands nothing on; a copy the app did not take is still Saved and is said in the alert with Report bug', async ({ page }) => {
  await finished(page, { mac: { handoffs: SOME, handoff: { state: 'cancelled' } }, stored: { [AFTER_KEY]: 'yoink' } });
  await row(page, 'team-photo_prepared.webp').getByRole('button', { name: 'Save and continue' }).click();
  await expect(status(page)).toHaveText('Save cancelled for team-photo_prepared.webp. No copy was saved.');
  await expect(row(page, 'team-photo_prepared.webp').locator('.row-act')).toHaveText(['Save and continue', 'Save']);
  await expect(page.locator('#b-act')).toContainText('Download 2 images');
  await expect(toast(page)).toHaveCount(0);
  await tidy(page, 1);

  await mac(page, { handoff: { state: 'saved-handoff-failed', message: 'The selected app did not accept the prepared copy' } });
  await row(page, 'team-photo_prepared.webp').getByRole('button', { name: 'Save and continue' }).click();
  await expect(toast(page)).toHaveText('team-photo_prepared.webp is saved, but Yoink did not take it. Open it from where you saved it. Report bug');
  await expect(row(page, 'team-photo_prepared.webp').locator('.chip-ok')).toHaveText('Saved');
  await expect(status(page)).toHaveText('');
  await expect(page.locator('#b-act')).toContainText('Download image');
  await tidy(page, 1);
});

test('after saving: a Shortcut is run on the saved copy and named in the status line; one that takes too long keeps the copy and says so', async ({ page }) => {
  await finished(page, { mac: { handoffs: SOME }, stored: { [AFTER_KEY]: 'shortcut:Resize for web' } });
  await row(page, 'team-photo_prepared.webp').getByRole('button', { name: 'Save and continue' }).click();
  await expect(status(page)).toHaveText('Saved team-photo_prepared.webp and passed it to the Shortcut “Resize for web”.');
  expect(await handoffs(page)).toEqual([{ artifactId: uuid(1), suggestedName: 'team-photo_prepared.webp', destination: 'shortcut', shortcutName: 'Resize for web' }]);

  await mac(page, { handoff: { state: 'saved-handoff-failed', message: 'The selected handoff took too long. The saved copy is still available.' } });
  await row(page, 'banner_prepared.webp').getByRole('button', { name: 'Save and continue' }).click();
  await expect(toast(page)).toHaveText('The Shortcut took too long. The saved copy is still there. Report bug');
  await expect(row(page, 'banner_prepared.webp').locator('.chip-ok')).toHaveText('Saved');
  await tidy(page, 0); // everything is saved: nothing left to download
});

test('after saving: with nothing on this Mac to hand to there is one faint line and no menu; a file that failed gets neither action', async ({ page }) => {
  await finished(page, { mac: { handoffs: { available: true, apps: { yoink: false }, shortcuts: [] } } });
  await expect(done(page).locator('p.faint', { hasText: 'To send a saved copy' })).toHaveText(HINT);
  await expect(done(page).locator('select')).toHaveCount(0);
  await expect(done(page).locator('.row-act')).toHaveText(['Save', 'Save']);
  await tidy(page, 1);

  const partial = await page.context().newPage();
  await finished(partial, { mac: { handoffs: SOME }, stored: { [AFTER_KEY]: 'yoink' },
    job: () => ({ id: 'job', state: 'partial', phase: 'Complete', progress: 2, total: 2, items: [ready('f1', 'team-photo.png', 1), { fileId: 'f2', name: 'banner.png', state: 'failed', artifactId: null, outputName: null, errorCode: 'input_limit', attributes: {} }] }) });
  await expect(row(partial, 'team-photo_prepared.webp').locator('.row-act')).toHaveText(['Save and continue', 'Save']);
  await expect(row(partial, 'banner.png').locator('.row-act')).toHaveCount(0);
  await tidy(partial, 1);
});

test('after saving: a Shortcut’s name is shown as text, in the menu and in the status line', async ({ page }) => {
  const evil = '"><img src=x onerror="window.__pwned=1">';
  await finished(page, { mac: { handoffs: { available: true, apps: {}, shortcuts: [evil] } } });
  await expect(menu(page).locator('option')).toHaveText(['Do nothing more', `Run Shortcut: ${evil}`]);
  await menu(page).selectOption(`shortcut:${evil}`);
  await row(page, 'team-photo_prepared.webp').getByRole('button', { name: 'Save and continue' }).click();
  await expect(status(page)).toHaveText(`Saved team-photo_prepared.webp and passed it to the Shortcut “${evil}”.`);
  await expect(page.locator('#win img[src="x"]')).toHaveCount(0);
  expect(await page.evaluate(() => window.__pwned)).toBeUndefined();
});

test('after saving: without a key this Mac is not asked what it can hand to', async ({ page }) => {
  await start(page, { mac: { lic: 'locked', handoffs: SOME } });
  await open(page);
  await page.waitForTimeout(500);
  expect(await calls(page, 'media_handoff_capabilities')).toEqual([]);
});
