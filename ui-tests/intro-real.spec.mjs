import { expect, test } from '@playwright/test';
import { openApp, serveCatalogue } from './catalogue-real.mjs';
import { readFileSync } from 'node:fs';
import { toolsSaid } from '../scripts/build-app-ui.mjs';

const TOOL_COUNT = JSON.parse(readFileSync(new URL('../ui/tools.json', import.meta.url), 'utf8')).length;

// The first-open intro (ui/intro): private text breaks up into the tools in the
// window's #intro frame, then Home without a key, or the launcher card on an activated Mac. The shell is stubbed (no Keychain, no licence server); every invoke is logged in __calls.
// Under automation the intro plays only with ?intro=auto (setup's ?setup=auto rule).
async function shell(page, { lic = 'locked', path = '/?intro=auto', crash = null, profile = 'development', film = 'in-page' } = {}) {
  await page.addInitScript(([lic, crash, film]) => {
    Object.assign(window, { __lic: lic, __calls: [], __saved: { setupDone: false, setupVersion: 1 } });
    const answers = {
      // The film's own full-screen window: 'own' answers when it is over; otherwise it can't open and plays in the page.
      intro_film_open: () => { if (film !== 'own') throw 'The first-open film could not open.'; return new Promise(r => { window.__filmOver = () => r(null); }); },
      crash_notice_pending: () => crash,
      license_state: () => window.__lic,
      license_status: () => null,
      app_settings_status: () => window.__saved,
      app_settings_save: a => { window.__saved = { ...window.__saved, ...a.update, setupVersion: 1 }; return window.__saved; },
      global_desktop_status: () => ({ settings: { enabled: false, windowsEnabled: false, openAtLogin: false, shortcuts: {} } }),
      dictation_hotkey_status: () => ({ state: 'disabled', key: 'right_option' }),
      dictation_model_status: () => ({ model_id: 'parakeet_v3', state: 'missing', message: '', progress: null }),
    };
    const free = new Set(['intro_film_open', 'license_state', 'license_status', 'license_activate', 'crash_notice_pending', 'support_ticket_updates', 'update_install_outcome', 'app_version', 'open_checkout_page']);
    const invoke = async (cmd, args) => {
      window.__calls.push([cmd, args === undefined ? null : JSON.parse(JSON.stringify(args))]);
      if (!free.has(cmd) && window.__lic !== 'active') throw 'license_required';
      return answers[cmd] ? answers[cmd](args) : null;
    };
    window.__TAURI__ = { core: { invoke }, event: { listen: async () => () => {}, emit: async () => {} } };
  }, [lic, crash, film]);
  await serveCatalogue(page);
  await page.route('**/api/release', route => route.fulfill({ json: { profile, tool_ids: profile === 'private-beta' ? ['loan_emi'] : [], version: '1.0.190', edition: null } }));
  return openApp(page, path);
}
const calls = (page, cmd) => page.evaluate(c => window.__calls.filter(x => x[0] === c).map(x => x[1]), cmd);
const intro = page => page.frameLocator('#intro');
const card = page => intro(page).locator('#card.on');
// Buttons on show in the intro, counted as AGENTS.md counts them (toggles excluded).
const introButtons = page => page.frame({ url: /officekit-intro\.html/ }).evaluate(() => [...document.querySelectorAll('button')]
  .filter(b => !b.hasAttribute('aria-pressed') && b.getClientRects().length && getComputedStyle(b).visibility !== 'hidden' && !b.closest('[style*="display: none"]')).length);
// The screen goes black, then the opening plays on the welcome page, which stays until Get started.
// An activated Mac then gets the launcher card; without a key Home itself is next.
async function getStarted(page, timeout = 5000) {
  await expect(intro(page).locator('#film')).toBeHidden({ timeout });
  await expect(intro(page).locator('#wel')).toBeVisible();
  await expect(card(page)).toHaveCount(0);
  expect(await introButtons(page)).toBe(1);
  await intro(page).locator('#go').click();
}
const sell = page => page.locator('#v-start .pitch h1');

test('without a key, Get started leads straight to Home: its headline, a way to buy and a way to enter a key, and nothing over it', async ({ page }) => {
  const problems = await shell(page);
  await expect(page.locator('#intro')).toBeVisible();
  expect(await page.evaluate(() => localStorage.getItem('officekit.intro.seen_v1'))).toBe('true');
  await getStarted(page);
  await expect(page.locator('#intro')).toBeHidden();
  await expect(page.locator('#intro')).not.toHaveAttribute('src', /.+/);
  expect(await page.locator('#win').evaluate(w => w.inert)).toBe(false);
  await expect(page.locator('#crumbs')).toHaveText('Home');
  // The headline that flew here has handed over to Home's own.
  await expect(sell(page).locator('span')).toHaveText([toolsSaid(TOOL_COUNT), 'Zero uploads.']);
  for (const line of await sell(page).locator('span').all()) await expect(line).toHaveCSS('visibility', 'visible');
  // A locked Mac gets no setup: every step is paid.
  await expect(page.locator('#setup.on')).toHaveCount(0);
  await page.locator('#v-start [data-act="buy"]').first().click();
  await expect.poll(() => calls(page, 'open_checkout_page')).toHaveLength(1);
  await page.locator('#v-start [data-act="activate"]').first().click();
  await expect(page.locator('#a-email')).toBeVisible();
  expect(problems).toEqual([]);

  // The next launch does not play the intro again (no ?intro=auto: the automation rule).
  await page.goto('/');
  await expect(page.locator('#v-start')).toBeVisible();
  await expect(page.locator('#intro')).toBeHidden();
});

test('on an activated Mac, Get started leads to the launcher card over its own Home', async ({ page }) => {
  const problems = await shell(page, { lic: 'active' });
  const film = intro(page).locator('#film');
  await expect(film).toBeVisible();
  await getStarted(page);
  await expect(card(page)).toBeVisible();
  await expect(intro(page).locator('#wel')).toBeHidden();
  expect(await introButtons(page)).toBeLessThanOrEqual(3);
  await expect(film).toBeHidden();
  // The page around the card is see-through and the same scheme as the window, so the real Home shows behind it.
  const look = f => f.evaluate(() => [getComputedStyle(document.documentElement).backgroundColor, getComputedStyle(document.body).backgroundColor, getComputedStyle(document.documentElement).colorScheme]);
  const [html, body, scheme] = await look(page.frame({ url: /officekit-intro\.html/ }));
  expect([html, body]).toEqual(['rgba(0, 0, 0, 0)', 'rgba(0, 0, 0, 0)']);
  expect(await page.locator('#intro').evaluate(f => [getComputedStyle(f).backgroundColor, getComputedStyle(f).colorScheme])).toEqual(['rgba(0, 0, 0, 0)', scheme]);
  // Behind the card the window can't be used yet; afterwards it can.
  expect(await page.locator('#win').evaluate(w => w.inert)).toBe(true);
  await intro(page).locator('#skip').click();
  await expect(page.locator('#intro')).toBeHidden();
  expect(await page.locator('#win').evaluate(w => w.inert)).toBe(false);
  expect(problems).toEqual([]);
});

test('on a Mac the film has the whole screen: this window goes black, waits underneath with the tools at rest', async ({ page }) => {
  const problems = await shell(page, { film: 'own' });
  // Until the film's window covers it, this window is black.
  await expect(page.locator('#intro')).toBeVisible();
  expect(await page.locator('#intro').evaluate(f => getComputedStyle(f).backgroundColor)).toBe('rgb(0, 0, 0)');
  await expect.poll(() => calls(page, 'intro_film_open')).toHaveLength(1);
  const [{ view }] = await calls(page, 'intro_film_open');
  expect(Object.keys(view).sort()).toEqual(['theme']);
  expect(view.theme).toMatch(/^(light|dark)$/);
  // Covered (the shell says so): the tools are in place, with nothing left to play; Home is behind it and can't be used yet.
  await page.evaluate(() => window.OfficeKitIntroHost.covered());
  await expect(intro(page).locator('#wel')).toBeVisible();
  await page.waitForTimeout(600);
  await expect(intro(page).locator('.wfield')).toHaveClass(/on/);
  await expect(intro(page).locator('.wmid')).toHaveCSS('opacity', '1');
  await expect(sell(page)).toBeVisible();
  expect(await page.locator('#win').evaluate(w => w.inert)).toBe(true);
  await page.evaluate(() => window.__filmOver());
  await getStarted(page);
  await expect(page.locator('#intro')).toBeHidden();
  expect(await page.locator('#win').evaluate(w => w.inert)).toBe(false);
  expect(problems).toEqual([]);
});

for (const how of ['plays to its end', 'is skipped']) test(`the film's own window: the opening on black, and ${how}`, async ({ page }) => {
  test.setTimeout(60_000);
  await page.setViewportSize({ width: 1728, height: 1117 });
  const problems = []; page.on('pageerror', e => problems.push(e.message));
  await page.addInitScript(() => {
    window.__calls = [];
    const shot = { theme: 'dark', frame: { x: 244, y: 130, w: 1240, h: 840 } };
    window.__TAURI__ = { core: { invoke: async c => { window.__calls.push(c); return c === 'intro_film_shot' ? shot : null; } } };
  });
  await page.goto('/assets/officekit-intro.html#film');
  await expect(page.locator('#film')).toHaveCSS('opacity', '1');
  await expect(page.locator('#wel')).toBeVisible();
  await expect(page.locator('#wel')).toHaveCSS('background-color', 'rgb(0, 0, 0)');
  await expect(page.locator('#go')).toBeHidden(); // nothing to press here but Sound and Skip
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
  if (how === 'is skipped') await page.locator('#skipi').click();
  await expect.poll(() => page.evaluate(() => window.__calls.at(-1)), { timeout: 15_000 }).toBe('intro_film_end');
  const said = await page.evaluate(() => window.__calls.filter(c => c !== 'intro_film_shot'));
  expect(said[0]).toBe('intro_film_show');
  await expect(page.locator('#film')).toBeHidden();
  for (const id of ['#wel', '#card']) await expect(page.locator(id)).toBeHidden(); // those belong to the main window
  if (how === 'plays to its end') expect(said).toEqual(['intro_film_show', 'intro_film_covered', 'intro_film_end']);
  expect(problems).toEqual([]);
});

test('the welcome page covers the private text, breaks into the tools, and says the name of the one pointed at', async ({ page }) => {
  const problems = await shell(page);
  const wall = intro(page).locator('.wwall'), field = intro(page).locator('.wfield'), name = intro(page).locator('.wname');
  await expect(wall).toHaveClass(/lit/);
  expect((await wall.locator('b').allTextContents()).join(' ')).toBe('Your files never leave your Mac');
  await expect(field).toHaveClass(/on/, { timeout: 9000 });
  await expect(intro(page).locator('.wmid')).toHaveCSS('opacity', '1');
  await expect(name).toHaveText('Everything runs on your Mac.');
  const tool = field.locator('span').first(), box = await tool.locator('svg').boundingBox();
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2, { steps: 4 });
  await expect(name).toHaveClass(/on/);
  expect(await field.locator('span').count()).toBeGreaterThanOrEqual(65);
  expect(problems).toEqual([]);
});

test('Esc leaves the opening; Sound can be turned off; the shortcut step knows its keys', async ({ page }) => {
  await shell(page, { lic: 'active' });
  const snd = intro(page).locator('#wel .wsnd');
  await expect(snd).toHaveAttribute('aria-pressed', 'true');
  await snd.click();
  await expect(snd).toHaveAttribute('aria-pressed', 'false');
  await page.keyboard.press('Escape');
  await expect(card(page)).toBeVisible();
  await page.keyboard.press('Control+Alt+Space');
  await expect(intro(page).locator('#keyline')).toHaveText('That’s the one. It works from any app.');
});

test('setup follows the intro on an activated Mac; a private beta is never asked for a key', async ({ page }) => {
  await shell(page, { lic: 'active', path: '/?intro=auto&setup=auto' });
  await getStarted(page);
  await expect(card(page)).toBeVisible();
  // Setup waits for the intro to hand over.
  await page.waitForTimeout(600);
  await expect(page.locator('#setup.on')).toHaveCount(0);
  await intro(page).locator('#next').click();
  await expect(page.locator('#intro')).toBeHidden();
  await expect(page.locator('#setup.on #pg-st')).toHaveText('What OfficeKit needs, and why');

  const beta = await page.context().newPage();
  await shell(beta, { profile: 'private-beta' });
  await getStarted(beta);
  await expect(card(beta)).toBeVisible();
});

test('a pending crash notice waits for the intro, and that launch skips setup', async ({ page }) => {
  await shell(page, { lic: 'active', path: '/?intro=auto&setup=auto', crash: { version: '1.0.190', macos: '26.2', restartEnabled: true } });
  await getStarted(page);
  await expect(page.locator('#sheet.on')).toHaveCount(0);
  await intro(page).locator('#skip').click(); // Skip on the last step ends the intro
  await expect(page.locator('#intro')).toBeHidden();
  await expect(page.locator('#sheet.on h2')).toHaveText('OfficeKit closed unexpectedly');
  await page.waitForTimeout(500);
  await expect(page.locator('#setup.on')).toHaveCount(0);
});

test('with Reduce motion nothing moves: only fades, in the intro and at the handover', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.addInitScript(() => {
    const seen = new Set(); window.__moved = () => [...seen];
    const watch = () => { for (const a of document.getAnimations()) {
      const frames = a.effect && a.effect.getKeyframes ? a.effect.getKeyframes() : [];
      const t = a.effect && a.effect.target;
      if (frames.some(k => (k.transform && k.transform !== 'none') || (k.filter && !/blur\(0/.test(k.filter)) || k.height)) seen.add(t && (t.id || String(t.className) || t.tagName));
    } requestAnimationFrame(watch); };
    requestAnimationFrame(watch);
  });
  await shell(page, { lic: 'active' });
  await expect(intro(page).locator('.wmid')).toHaveCSS('opacity', '1');
  await getStarted(page); // straight to the tools, already in their places
  // The init script runs in the intro's frame too: each page keeps its own record.
  expect(await page.frame({ url: /officekit-intro\.html/ }).evaluate(() => window.__moved())).toEqual([]);
  await intro(page).locator('#next').click();
  await expect(page.locator('#intro')).toBeHidden();
  expect(await page.evaluate(() => window.__moved())).toEqual([]);
});

test('with Reduce motion and no key, Home is next too', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await shell(page);
  await getStarted(page);
  await expect(page.locator('#intro')).toBeHidden();
  await expect(sell(page)).toBeVisible();
});

test('under automation, without ?intro=auto, the intro never plays', async ({ page }) => {
  await shell(page, { path: '/' });
  await expect(page.locator('#intro')).toBeHidden();
  expect(await page.evaluate(() => localStorage.getItem('officekit.intro.seen_v1'))).toBeNull();
});

// The window is inert under the intro. A page that never gets as far as saying it is ready (its script is broken here)
// must not keep it so: the window's own limit hands it back (ui/wire/intro.js; the limits are ui/data/intro.js's).
test('an intro page that breaks does not keep the window: Home can be used when the page’s limit is up', async ({ page }) => {
  await page.clock.install();
  await page.route('**/assets/officekit-intro.js', route => route.fulfill({ contentType: 'text/javascript', body: 'throw new Error("the intro page broke");' }));
  await shell(page);
  await expect(page.locator('#intro')).toBeVisible();
  expect(await page.locator('#win').evaluate(w => w.inert)).toBe(true);
  expect(await page.evaluate(() => typeof window.OfficeKitIntroHost)).toBe('object');
  await page.clock.fastForward(await page.evaluate(() => window.OfficeKitIntroData.READY_WITHIN_MS));
  await expect(page.locator('#intro')).toBeHidden();
  expect(await page.locator('#win').evaluate(w => w.inert)).toBe(false);
  expect(await page.evaluate(() => typeof window.OfficeKitIntroHost)).toBe('undefined');
  await page.locator('.tbar [data-nav="tools"]').click();
  await expect(page.locator('#v-tools')).toBeVisible();
  // Seen once: it does not come back on the next open.
  expect(await page.evaluate(() => localStorage.getItem('officekit.intro.seen_v1'))).toBe('true');
});
