import { expect, test } from '@playwright/test';
import { routeAuthenticatedApi } from './authenticated-app.mjs';
import { buttonCount } from './catalogue-real.mjs';
import { goTool, licenceRow } from './go-tool.mjs';
import { PACKAGED, policy, underCsp } from './csp-parity.mjs';

// The shipped page under the packaged Content-Security-Policy, in a real browser (the old page's version was
// legacy/ui-tests/csp-navigation.spec.mjs). The policy is read from src-tauri/tauri.conf.json and sent as a response
// header with every page and frame; the real local API answers. Nothing may be refused by the policy and nothing may
// throw, on the main flows of the window. The last tests prove a refusal is seen when the policy is tighter.
const STATUS = { activation_id: 'dGWuTkBfdEVWjS4Qh39fJA', edition: 'paid', features: [], device_slots_used: 1, device_slots_allowed: 3, last_checked_epoch: Math.floor(Date.now() / 1000) - 60, offline_until_epoch: null, offline_capable: true, check_overdue: false };
const FEED = JSON.stringify({ schema: 1, versions: [{ version: '9.9.9', date: '2026-12-19', new: ['Copy text in screenshots'], improved: [], fixed: [] }] });
// A native shell that answers the licence and logs every command; `lic` is the native licence state.
async function shell(page, lic = 'active') {
  await page.addInitScript(([lic, status, feed]) => {
    Object.assign(window, { __lic: lic, __calls: [], __listeners: {} });
    const free = new Set(['license_state', 'license_status', 'license_activate', 'open_checkout_page', 'crash_notice_pending', 'support_ticket_updates', 'update_install_outcome', 'app_version', 'intro_film_open']);
    const answers = {
      license_state: () => window.__lic, license_status: () => (window.__lic === 'active' ? status : null),
      intro_film_open: () => { throw 'The first-open film could not open.'; },
      app_settings_status: () => ({ setupDone: true, setupCompletedAt: '2026-11-03', glass: 'tinted', modelId: 'parakeet_v3', setupVersion: 1 }),
      global_desktop_status: () => ({ available: true, settings: { enabled: true, windowsEnabled: false, openAtLogin: false, shortcuts: {} }, registrationFailures: [] }),
      release_feed_fetch: () => feed, support_ticket_list: () => [],
      result_save: a => ({ state: 'saved', name: a.suggestedName }),
    };
    const invoke = async (cmd, args) => {
      window.__calls.push(cmd);
      if (!free.has(cmd) && window.__lic !== 'active') throw 'license_required';
      return answers[cmd] ? answers[cmd](args) : null;
    };
    window.__TAURI__ = { core: { invoke }, event: { listen: async (n, fn) => { window.__listeners[n] = fn; return () => {}; }, emit: async () => {} } };
  }, [lic, STATUS, FEED]);
}
async function start(page, { lic = 'active', path = '/', header } = {}) {
  page.setDefaultTimeout(10_000);
  const seen = await underCsp(page, header);
  if (lic) await shell(page, lic);
  await routeAuthenticatedApi(page);
  await page.goto(path);
  await expect(page.locator('#v-start')).toBeVisible();
  return seen;
}
const clean = seen => expect([...seen.violations, ...seen.problems]).toEqual([]);
const sheet = page => page.locator('#sheet.on');
const called = (page, cmd) => page.evaluate(c => window.__calls.includes(c), cmd);

test('the policy under test is the packaged one, and every page is answered with it', async ({ page }) => {
  expect(PACKAGED['script-src']).toBe("'self'");
  expect(policy()).toContain("script-src 'self'");
  expect(policy()).toContain(`connect-src ${PACKAGED['connect-src']}`);
  expect(policy().split('; ')).toHaveLength(Object.keys(PACKAGED).length);
  const seen = await start(page);
  expect(seen.served).toContain('/');
  const sent = await page.evaluate(async () => (await fetch(location.href, { cache: 'no-store' })).headers.get('content-security-policy'));
  expect(sent).toBe(policy());
  clean(seen);
});

test('Home, Tools, tools of each kind, search, Settings, Help and License details work under the packaged policy', async ({ page }) => {
  test.setTimeout(150_000);
  const seen = await start(page);
  // Home, then every group page of Tools.
  await page.locator('.tbar [data-nav="tools"]').click();
  await expect(page.locator('#v-tools')).toBeVisible();
  const groups = await page.locator('#nav [data-cat]').evaluateAll(all => all.map(b => b.dataset.cat));
  expect(groups.length).toBeGreaterThan(3);
  for (const cat of groups) { await page.locator(`#nav [data-cat="${cat}"]`).click(); await expect(page.locator('#v-tools .tl').first()).toBeVisible(); }
  // A calculator the API answers.
  await goTool(page, 'loan_emi');
  await expect(page.locator('#tresult tbody tr').first()).toBeVisible();
  expect(await buttonCount(page)).toBeLessThanOrEqual(3);
  // A picture made in the page, saved through the shell.
  await goTool(page, 'qr_generator');
  await page.locator('#v-tool input[type=text]:visible, #v-tool input[type=url]:visible, #v-tool input:not([type]):visible').first().fill('https://example.com');
  await expect(page.locator('#b-act')).toBeEnabled();
  await page.locator('#b-act').click();
  await expect.poll(() => called(page, 'result_save')).toBe(true);
  expect(await buttonCount(page)).toBeLessThanOrEqual(3);
  // A text tool, a page that draws HTML, a colour tool, a table, file tools, both editors, and the system pages.
  for (const id of ['devtools_format', 'markdown_editor', 'color_converter', 'data_converter', 'pdf_merge', 'image_batch', 'pdf_editor', 'screenshot_editor',
    'storage_analyzer', 'system_resources', 'network_diagnostics', 'voice_transcription', 'media_toolkit', 'clipboard_manager']) {
    await goTool(page, id);
    await expect(page.locator('#v-tool'), id).toBeVisible();
    await expect(page.locator('#v-tool > *').first(), id).toBeVisible();
    await page.waitForLoadState('networkidle');
  }
  // ⌘K finds a tool through the API and opens it.
  await page.keyboard.press('Meta+k');
  await expect(page.locator('#pal')).toHaveClass(/on/);
  await page.locator('#pin').fill('split');
  await expect(page.locator('#presults .res b').first()).toBeVisible();
  await page.locator('#presults .res', { has: page.locator('b', { hasText: /^Split$/ }) }).first().click();
  await expect(page.locator('#crumbs')).toContainText('Split');
  // Every Settings page.
  await page.locator('.tbar [data-nav="settings"]').click();
  const panes = await page.locator('#v-settings [data-set]').evaluateAll(all => all.map(b => b.dataset.set));
  expect(panes.length).toBeGreaterThan(4);
  for (const p of panes) { await page.locator(`#v-settings [data-set="${p}"]`).click(); await expect(page.locator('#v-settings h1')).toBeVisible(); await page.waitForLoadState('networkidle'); }
  // License details.
  await page.locator('#v-settings [data-set="general"]').click();
  await (await licenceRow(page)).locator('[data-act="licence"]').click();
  await expect(sheet(page)).toContainText('1 of 3');
  await page.keyboard.press('Escape');
  await expect(sheet(page)).toHaveCount(0);
  // The ? menu: What's new, then Help & feedback.
  await page.locator('#helpbtn').click();
  await expect(page.locator('#helpmenu')).toHaveClass(/on/);
  await page.locator('#helpmenu').getByRole('menuitem', { name: /Keyboard shortcuts/ }).click();
  await expect(sheet(page)).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(sheet(page)).toHaveCount(0);
  await page.locator('#helpbtn').click();
  await page.locator('#helpmenu').getByRole('menuitem', { name: 'Report a problem…' }).click();
  await expect(sheet(page).locator('h2')).toHaveText('Help & feedback');
  expect(await buttonCount(page)).toBeLessThanOrEqual(3);
  await page.keyboard.press('Escape');
  await expect(sheet(page)).toHaveCount(0);
  // Activity, Files and back Home.
  for (const nav of ['activity', 'files', 'start']) { await page.locator(`.tbar [data-nav="${nav}"]`).click(); await expect(page.locator(`#v-${nav}`)).toBeVisible(); }
  clean(seen);
});

test('without a key: the checkout press and the Activate page work under the packaged policy', async ({ page }) => {
  const seen = await start(page, { lic: 'locked' });
  await page.locator('#v-start .deal [data-act="buy"]').first().click();
  await expect.poll(() => called(page, 'open_checkout_page')).toBe(true);
  await page.locator('#v-start .deal [data-act="activate"]').click();
  await expect(page.locator('#v-activate h1')).toHaveText('Activate OfficeKit');
  expect(await buttonCount(page)).toBeLessThanOrEqual(3);
  await page.locator('#a-email').fill('buyer@example.com');
  await page.locator('#a-key').fill('OKIT-SECRET-KEY-1234');
  await page.locator('#a-go').click();
  await expect.poll(() => called(page, 'license_activate')).toBe(true);
  clean(seen);
});

test('in a browser with no shell, a result is downloaded through a blob link the policy allows', async ({ page }) => {
  const seen = await start(page, { lic: null });
  await goTool(page, 'qr_generator');
  await page.locator('#v-tool input[type=text]:visible, #v-tool input[type=url]:visible, #v-tool input:not([type]):visible').first().fill('https://example.com');
  await expect(page.locator('#b-act')).toBeEnabled();
  const download = page.waitForEvent('download');
  await page.locator('#b-act').click();
  expect((await download).suggestedFilename()).toMatch(/\.png$/);
  clean(seen);
});

test('the first-open intro plays in its frame under the packaged policy', async ({ page }) => {
  const seen = await start(page, { lic: 'locked', path: '/?intro=auto' });
  const intro = page.frameLocator('#intro');
  await expect(page.locator('#intro')).toBeVisible();
  await expect(intro.locator('#wel')).toBeVisible();
  await expect(intro.locator('#film')).toBeHidden({ timeout: 10_000 });
  await intro.locator('#go').click();
  await expect(page.locator('#intro')).toBeHidden();
  await expect(page.locator('#crumbs')).toHaveText('Home');
  expect(seen.served).toContain('/assets/officekit-intro.html');
  clean(seen);
});

// The other windows the shell opens ship under the same policy.
for (const [path, shows] of [['/quick-controls.html', 'h1, h2'], ['/assets/meeting-result.html', '.pomeetcard'], ['/assets/coach-workspace.html', 'body > *'],
  ['/assets/ergonomics-companion.html', 'body > *']]) {
  test(`${path} loads its scripts and styles under the packaged policy`, async ({ page }) => {
    const seen = await underCsp(page);
    await page.addInitScript(() => { window.__TAURI__ = { core: { invoke: async () => null }, event: { listen: async () => () => {}, emit: async () => {} } }; });
    await page.goto(path);
    await expect(page.locator(shows).first()).toBeAttached();
    await page.waitForLoadState('networkidle');
    expect(seen.served).toContain(path);
    expect(await page.evaluate(() => [...document.scripts].filter(s => s.src).length)).toBeGreaterThan(0);
    expect(seen.violations).toEqual([]);
  });
}

// The proof that this spec can fail: the same pages under a tighter policy are refused, and the refusal is collected.
test('a policy without inline styles is refused on Home, and the refusal is reported', async ({ page }) => {
  const seen = await start(page, { header: policy({ 'style-src': "'self'" }) });
  await expect.poll(() => seen.violations.filter(v => v.startsWith('style-src')).length).toBeGreaterThan(0);
});

test('a policy that cannot reach the local API is refused, and the refusal is reported', async ({ page }) => {
  page.setDefaultTimeout(10_000);
  const seen = await underCsp(page, policy({ 'connect-src': "'none'" }));
  await shell(page);
  await routeAuthenticatedApi(page);
  await page.goto('/');
  await expect.poll(() => seen.violations.filter(v => v.startsWith('connect-src')).length).toBeGreaterThan(0);
});

test('a policy without frames refuses the intro frame, and the refusal is reported', async ({ page }) => {
  page.setDefaultTimeout(10_000);
  const seen = await underCsp(page, policy({ 'frame-src': "'none'" }));
  await shell(page, 'locked');
  await routeAuthenticatedApi(page);
  await page.goto('/?intro=auto');
  await expect.poll(() => seen.violations.filter(v => v.startsWith('frame-src')).length).toBeGreaterThan(0);
});
