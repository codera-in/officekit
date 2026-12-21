import { expect, test } from '@playwright/test';
import { openApp, serveCatalogue } from './catalogue-real.mjs';

// The first-open intro (ui/intro): a film of the app's own screens in the
// window's #intro frame, landing on the real Home with the setup card over it. The shell is stubbed (no Keychain, no licence server); every invoke is logged in __calls.
// Under automation the intro plays only with ?intro=auto (setup's ?setup=auto rule).
async function shell(page, { lic = 'locked', path = '/?intro=auto', crash = null, activate = 'ok', profile = 'development', film = 'in-page' } = {}) {
  await page.addInitScript(([lic, crash, activate, film]) => {
    Object.assign(window, { __lic: lic, __calls: [], __saved: { setupDone: false, setupVersion: 1 } });
    const answers = {
      // The film's own full-screen window: 'own' answers when it is over; otherwise it can't open and plays in the page.
      intro_film_open: () => { if (film !== 'own') throw 'The first-open film could not open.'; return new Promise(r => { window.__filmOver = () => r(null); }); },
      crash_notice_pending: () => crash,
      license_state: () => window.__lic,
      license_status: () => null,
      license_activate: () => {
        if (activate !== 'ok') throw activate;
        window.__lic = 'active'; return { device_slots_used: 2, device_slots_allowed: 3 };
      },
      app_settings_status: () => window.__saved,
      app_settings_save: a => { window.__saved = { ...window.__saved, ...a.update, setupVersion: 1 }; return window.__saved; },
      global_desktop_status: () => ({ settings: { enabled: false, windowsEnabled: false, openAtLogin: false, shortcuts: {} } }),
      dictation_hotkey_status: () => ({ state: 'disabled', key: 'right_option' }),
      dictation_model_status: () => ({ model_id: 'parakeet_v3', state: 'missing', message: '', progress: null }),
    };
    const free = new Set(['intro_film_open', 'intro_film_view', 'license_state', 'license_status', 'license_activate', 'crash_notice_pending', 'support_ticket_updates', 'update_install_outcome', 'app_version', 'open_checkout_page']);
    const invoke = async (cmd, args) => {
      window.__calls.push([cmd, args === undefined ? null : JSON.parse(JSON.stringify(args))]);
      if (!free.has(cmd) && window.__lic !== 'active') throw 'license_required';
      return answers[cmd] ? answers[cmd](args) : null;
    };
    window.__TAURI__ = { core: { invoke }, event: { listen: async () => () => {}, emit: async () => {} } };
  }, [lic, crash, activate, film]);
  await serveCatalogue(page);
  await page.route('**/api/release', route => route.fulfill({ json: { profile, tool_ids: profile === 'private-beta' ? ['loan_emi'] : [], version: '1.0.190', edition: null } }));
  return openApp(page, path);
}
const calls = (page, cmd) => page.evaluate(c => window.__calls.filter(x => x[0] === c).map(x => x[1]), cmd);
const intro = page => page.frameLocator('#intro');
const step = (page, n) => intro(page).locator(`.okstep.on[data-s="${n}"]`);
// Buttons on show in the intro, counted as AGENTS.md counts them (toggles, and the film's inert pictures, excluded).
const introButtons = page => page.frame({ url: /officekit-intro\.html/ }).evaluate(() => [...document.querySelectorAll('button')]
  .filter(b => !b.closest('[inert]') && !b.hasAttribute('aria-pressed') && b.getClientRects().length && getComputedStyle(b).visibility !== 'hidden' && !b.closest('[style*="display: none"]')).length);
async function toSteps(page) {
  await expect(intro(page).locator('#film')).toBeVisible();
  await intro(page).locator('#skipi').click();
  await expect(step(page, 1)).toBeVisible();
}

test('the first open plays the opening, keeps the picks, lets a locked Mac go on free and lands on Home for a new user', async ({ page }) => {
  const problems = await shell(page, { activate: 'That email and license key don’t match. Check both and try again.' });
  await expect(page.locator('#intro')).toBeVisible();
  expect(await page.evaluate(() => localStorage.getItem('officekit.intro.seen_v1'))).toBe('true');
  await toSteps(page);
  expect(await introButtons(page)).toBeLessThanOrEqual(3);

  // The card sits over the real Home: the real sidebar changes as the picks are ticked, before anything is finished.
  await expect(page.locator('#v-start h1')).toHaveText('Welcome to OfficeKit');
  const first = page.locator('#nav .ni[data-cat]').nth(0), before = await first.getAttribute('data-cat');
  const box = name => intro(page).getByRole('checkbox', { name });
  await box('Files and folders').check();
  await expect(first).toHaveAttribute('data-cat', 'File Utilities');
  await box('Files and folders').uncheck();
  await expect(first).toHaveAttribute('data-cat', before);
  await box('Files and folders').check();
  await box('Private information').check();
  await intro(page).locator('#next').click();
  await expect(step(page, 2)).toBeVisible();
  await expect(intro(page).locator('#buy')).toBeVisible();
  expect(await introButtons(page)).toBeLessThanOrEqual(3);

  // The mock's checks first; then the licence's own answer, word for word.
  await intro(page).locator('#next').click();
  await expect(intro(page).locator('#amsg')).toHaveText('Enter the email you bought OfficeKit with.');
  await intro(page).locator('#em').fill('me@example.com');
  await intro(page).locator('#lk').fill('OK1-WRONG-KEY');
  await intro(page).locator('#next').click();
  await expect(intro(page).locator('#amsg')).toHaveText('That email and license key don’t match. Check both and try again.');
  expect(await calls(page, 'license_activate')).toEqual([{ email: 'me@example.com', licenseKey: 'OK1-WRONG-KEY' }]);
  await expect(intro(page).locator('#next')).toHaveText('Try again');

  await intro(page).locator('#buy').click();
  await expect.poll(() => calls(page, 'open_checkout_page')).toHaveLength(1);

  await intro(page).locator('#skip').click(); // "Use the free tools for now"
  await expect(step(page, 3)).toBeVisible();
  expect(await introButtons(page)).toBeLessThanOrEqual(3);
  await intro(page).locator('#next').click(); // Start using OfficeKit
  await expect(page.locator('#intro')).toBeHidden();
  await expect(page.locator('#intro')).not.toHaveAttribute('src', /.+/);
  await expect(page.locator('#crumbs')).toHaveText('Home');
  await expect(page.locator('#v-start h1')).toHaveText('Welcome to OfficeKit');
  // "We'll put those tools first": the picked groups lead the sidebar's Tools list, and stay there.
  await expect(page.locator('#nav .ni[data-cat]').nth(0)).toHaveAttribute('data-cat', 'File Utilities');
  // (This catalogue has no Privacy tools, so that pick changes nothing; the rest keep their order.)
  await expect(page.locator('#nav .ni[data-cat]').nth(1)).toHaveAttribute('data-cat', 'Storage & Cleanup');
  await expect(page.locator('#nav .ni[data-cat]').nth(2)).toHaveAttribute('data-cat', 'PDF & Documents');
  expect(await page.evaluate(() => localStorage.getItem('officekit.intro.picks_v1'))).toBe('["files","privacy"]');
  // A locked Mac gets no setup (every step is paid); nothing typed was kept.
  await expect(page.locator('#setup.on')).toHaveCount(0);
  const kept = await page.evaluate(() => JSON.stringify(localStorage) + JSON.stringify(sessionStorage));
  expect(kept).not.toContain('me@example.com');
  expect(kept).not.toContain('OK1-WRONG-KEY');
  expect(problems).toEqual([]);

  // The next launch keeps the order and does not play the intro again (no ?intro=auto: the automation rule).
  await page.goto('/');
  await expect(page.locator('#v-start')).toBeVisible();
  await expect(page.locator('#intro')).toBeHidden();
  await expect(page.locator('#nav .ni[data-cat]').nth(0)).toHaveAttribute('data-cat', 'File Utilities');

  // "You can change this any time": Settings › General › Sidebar, on a Mac that isn't activated too.
  await page.locator('.ni[data-nav="settings"]').click();
  const pick = name => page.locator('#v-settings').getByRole('checkbox', { name, exact: true });
  await expect(pick('Files and folders')).toBeChecked();
  await expect(pick('PDFs')).not.toBeChecked();
  await pick('Files and folders').uncheck();
  await pick('Private information').uncheck();
  await expect(page.locator('#nav .ni[data-cat]').nth(0)).toHaveAttribute('data-cat', 'PDF & Documents');
  await pick('Files and folders').check();
  await expect(page.locator('#nav .ni[data-cat]').nth(0)).toHaveAttribute('data-cat', 'File Utilities');
  await page.goto('/');
  await expect(page.locator('#nav .ni[data-cat]').nth(0)).toHaveAttribute('data-cat', 'File Utilities');
  expect(await page.evaluate(() => localStorage.getItem('officekit.intro.picks_v1'))).toBe('["files"]');
});

test('the film shows the app’s own screens, then lands on this Mac’s real Home, which its last window already showed', async ({ page }) => {
  test.setTimeout(60_000);
  const problems = await shell(page);
  const film = intro(page).locator('#film');
  await expect(film.locator('[data-win="voice"] .pg-live')).toContainText('board pack goes out', { timeout: 6000 });
  await expect(film.locator('[data-win="mask"] pre .masked')).toHaveCount(3, { timeout: 8000 });
  await expect(film.locator('[data-win="home"] #v-start h1')).toHaveText('Welcome to OfficeKit', { timeout: 12000 });
  // Its screens are pictures: nothing in them takes focus or a click.
  expect(await film.locator('.win').evaluateAll(all => all.length === 6 && all.every(w => w.inert))).toBe(true);
  await expect(step(page, 1)).toBeVisible({ timeout: 15000 });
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

test('on a Mac the film has the whole screen: this window goes black, waits at Home underneath, then shows the card', async ({ page }) => {
  const problems = await shell(page, { film: 'own' });
  // Until the film's window covers it, this window is black.
  await expect(page.locator('#intro')).toBeVisible();
  expect(await page.locator('#intro').evaluate(f => getComputedStyle(f).backgroundColor)).toBe('rgb(0, 0, 0)');
  await expect.poll(() => calls(page, 'intro_film_open')).toHaveLength(1);
  const [{ view }] = await calls(page, 'intro_film_open');
  expect(Object.keys(view).sort()).toEqual(['home', 'side', 'theme']);
  expect(view.theme).toMatch(/^(light|dark)$/);
  expect(view.side).toBeGreaterThan(150);
  // Covered (the shell says so): Home is in place, and it can't be used yet.
  await page.evaluate(() => window.OfficeKitIntroHost.covered());
  await expect(page.locator('#intro')).toBeHidden();
  await expect(page.locator('#v-start h1')).toHaveText('Welcome to OfficeKit');
  expect(await page.locator('#win').evaluate(w => w.inert)).toBe(true);
  // The film is handed this Mac's Home as it fills in.
  await expect.poll(async () => (await calls(page, 'intro_film_view')).at(-1)?.view.home || '').toContain('Welcome to OfficeKit');
  await page.evaluate(() => window.__filmOver());
  await expect(step(page, 1)).toBeVisible();
  await expect(intro(page).locator('#film')).toBeHidden();
  await intro(page).locator('#skip').click();
  await expect(page.locator('#intro')).toBeHidden();
  expect(await page.locator('#win').evaluate(w => w.inert)).toBe(false);
  expect(problems).toEqual([]);
});

for (const how of ['plays to its end', 'is skipped']) test(`the film's own window: black first, lands where the OfficeKit window sits, and ${how}`, async ({ page }) => {
  test.setTimeout(60_000);
  await page.setViewportSize({ width: 1728, height: 1117 });
  const problems = []; page.on('pageerror', e => problems.push(e.message));
  await page.addInitScript(() => {
    window.__calls = [];
    const shot = { home: '<svg><defs></defs></svg><div class="win" id="win"><nav class="side"></nav><main><h1>My own Home</h1></main></div>', theme: 'dark', side: 224, frame: { x: 244, y: 130, w: 1240, h: 840 } };
    window.__TAURI__ = { core: { invoke: async c => { window.__calls.push(c); return c === 'intro_film_shot' ? shot : null; } } };
    // Where its Home was in the last frame before the film went away.
    requestAnimationFrame(function f() { const h = document.querySelector('[data-win="home"] .win h1'); if (h) { const r = h.closest('.win').getBoundingClientRect(); window.__landed = [r.x, r.y, r.width, r.height].map(Math.round); } requestAnimationFrame(f); });
  });
  await page.goto('/assets/officekit-intro.html#film');
  await expect(page.locator('#film')).toHaveCSS('opacity', '1');
  await expect(page.locator('#film')).toHaveCSS('background-color', 'rgb(0, 0, 0)');
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
  if (how === 'is skipped') await page.locator('#skipi').click();
  await expect.poll(() => page.evaluate(() => window.__calls.at(-1)), { timeout: 20_000 }).toBe('intro_film_end');
  const said = await page.evaluate(() => window.__calls.filter(c => c !== 'intro_film_shot'));
  expect(said[0]).toBe('intro_film_show');
  await expect(page.locator('#film')).toBeHidden();
  await expect(page.locator('#card')).toBeHidden(); // the card belongs to the main window
  if (how === 'plays to its end') { expect(said).toEqual(['intro_film_show', 'intro_film_covered', 'intro_film_end']); expect(await page.evaluate(() => window.__landed)).toEqual([244, 130, 1240, 840]); }
  expect(problems).toEqual([]);
});

test('Esc skips the film; Sound can be turned off; the shortcut step knows its keys', async ({ page }) => {
  await shell(page, { lic: 'active' });
  const snd = intro(page).locator('#snd');
  await expect(snd).toHaveAttribute('aria-pressed', 'true');
  await snd.click();
  await expect(snd).toHaveAttribute('aria-pressed', 'false');
  await page.keyboard.press('Escape');
  await expect(step(page, 1)).toBeVisible();
  await intro(page).locator('#next').click();
  await expect(step(page, 3)).toBeVisible();
  await page.keyboard.press('Control+Alt+Space');
  await expect(intro(page).locator('#keyline')).toHaveText('That’s the one. It works from any app.');
});

test('Unlock activates through the licence, then setup follows the intro', async ({ page }) => {
  await shell(page, { path: '/?intro=auto&setup=auto' });
  await toSteps(page);
  await intro(page).locator('#next').click();
  await intro(page).locator('#em').fill('buyer@example.com');
  await intro(page).locator('#lk').fill('OK1-GOOD-KEY');
  await intro(page).locator('#lk').press('Enter');
  await expect(intro(page).locator('#amsg')).toHaveText('Unlocked. This Mac is 2 of 3 on your license.');
  expect(await calls(page, 'license_activate')).toEqual([{ email: 'buyer@example.com', licenseKey: 'OK1-GOOD-KEY' }]);
  await expect(intro(page).locator('#em')).toHaveValue('');
  await expect(intro(page).locator('#lk')).toHaveValue('');
  await expect(page.locator('#pg-pill')).toBeHidden();
  // The licence is active now, but setup waits for the intro to hand over.
  await page.waitForTimeout(600);
  await expect(page.locator('#setup.on')).toHaveCount(0);
  await intro(page).locator('#next').click();
  await expect(step(page, 3)).toBeVisible();
  await intro(page).locator('#next').click();
  await expect(page.locator('#intro')).toBeHidden();
  await expect(page.locator('#setup.on #pg-st')).toHaveText('What OfficeKit needs, and why');
});

test('a Mac that is already activated skips Unlock; a private beta never asks', async ({ page }) => {
  await shell(page, { lic: 'active' });
  await toSteps(page);
  await intro(page).locator('#next').click();
  await expect(step(page, 3)).toBeVisible();
  expect(await calls(page, 'license_activate')).toEqual([]);

  const beta = await page.context().newPage();
  await shell(beta, { profile: 'private-beta' });
  await toSteps(beta);
  await intro(beta).locator('#next').click();
  await expect(step(beta, 3)).toBeVisible();
});

test('a pending crash notice waits for the intro, and that launch skips setup', async ({ page }) => {
  await shell(page, { lic: 'active', path: '/?intro=auto&setup=auto', crash: { version: '1.0.190', macos: '26.2', restartEnabled: true } });
  await toSteps(page);
  await expect(page.locator('#sheet.on')).toHaveCount(0);
  await intro(page).locator('#skip').click(); // Skip on the first step ends the intro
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
  await toSteps(page);
  await intro(page).getByRole('checkbox', { name: 'PDFs' }).check();
  await intro(page).locator('#next').click();
  await expect(step(page, 3)).toBeVisible();
  // The init script runs in the intro's frame too: each page keeps its own record.
  expect(await page.frame({ url: /officekit-intro\.html/ }).evaluate(() => window.__moved())).toEqual([]);
  await intro(page).locator('#next').click();
  await expect(page.locator('#intro')).toBeHidden();
  expect(await page.evaluate(() => window.__moved())).toEqual([]);
});

test('under automation, without ?intro=auto, the intro never plays', async ({ page }) => {
  await shell(page, { path: '/' });
  await expect(page.locator('#intro')).toBeHidden();
  expect(await page.evaluate(() => localStorage.getItem('officekit.intro.seen_v1'))).toBeNull();
});
