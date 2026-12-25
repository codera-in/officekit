import { expect, test } from '@playwright/test';
import { buttonCount, openApp, rec, serveCatalogue } from './catalogue-real.mjs';
import { goGroup, goTool } from './go-tool.mjs';
import { calls, openSettings, pane, startSettings } from './settings-stub.mjs';

// The keyboard, focus and settings behaviours of the released 1.0.190 page that the redesigned window had lost (the
// "Gaps" of docs/parity/test-migration/browser-shell-settings-system.md, "Keyboard and screen reader" and
// "Behaviour"), in a real browser. The shell is stubbed as in shell-parity.spec.mjs and settings-stub.mjs; the
// catalogue is the fixed one of catalogue-real.mjs.
const KEY = 'officekit.records.v1';
async function start(page, { records = null, storage = {}, native = {}, path = '/', tools = null } = {}) {
  await page.addInitScript(([key, records, storage, native]) => {
    if (!sessionStorage.getItem('seeded-once')) { sessionStorage.setItem('seeded-once', '1'); if (records) localStorage.setItem(key, JSON.stringify(records)); for (const [k, v] of Object.entries(storage)) localStorage.setItem(k, v); }
    Object.assign(window, { __calls: [], __listeners: {}, __n: native });
    const invoke = async (cmd, args) => {
      window.__calls.push({ command: cmd, args: args === undefined ? null : JSON.parse(JSON.stringify(args)) });
      if (cmd === 'license_state') return 'active';
      if (cmd === 'license_status') return { device_slots_used: 1, device_slots_allowed: 3 };
      if (cmd === 'app_settings_status') return { setupDone: true, setupVersion: 1 };
      if (cmd === 'update_download_status') return { state: 'idle' };
      const v = window.__n[cmd];
      if (typeof v === 'string' && v.startsWith('fn:')) return (0, eval)(v.slice(3))(args, window);
      return v === undefined ? null : JSON.parse(JSON.stringify(v));
    };
    window.__TAURI__ = { core: { invoke }, event: { listen: async (n, fn) => { (window.__listeners[n] ||= []).push(fn); return () => {}; }, emit: async () => {} } };
  }, [KEY, records, storage, native]);
  await serveCatalogue(page, tools ? { tools } : {});
  await page.route('**/api/release', route => route.fulfill({ json: { profile: 'development', tool_ids: [], version: '1.0.190', edition: null } }));
  await page.route('**/api/system/check-update', route => route.fulfill({ json: { status: 'up_to_date', current_version: '1.0.190', latest_version: '1.0.190', update_available: false, release_notes: '' } }));
  await page.route('**/api/communications/banner', route => route.fulfill({ json: { active: false, banner_type: 'info', message: '' } }));
  return openApp(page, path);
}
const stored = page => page.evaluate(key => JSON.parse(localStorage.getItem(key) || 'null'), KEY);
const focused = page => page.evaluate(() => { const a = document.activeElement; return a ? `${a.tagName.toLowerCase()}${a.id ? `#${a.id}` : ''}` : ''; });

/* ── Return and Space press a tool's star (legacy tools-page.spec "hover shows the star and clicking it toggles the
   favourite; the keyboard does the same") ── */

test('a tool’s star: Return adds the favourite and Space removes it, and the focus stays on the star', async ({ page }) => {
  const problems = await start(page, { records: { version: 1, favorites: [], recents: [], savedResults: [] } });
  await goGroup(page, 'Money & numbers');
  const star = page.locator('#wall [data-ok-star="loan_emi"]');
  await star.focus();
  await expect(star).toHaveCSS('opacity', '1'); // shown while it has the focus
  await page.keyboard.press('Enter');
  await expect.poll(async () => (await stored(page)).favorites).toEqual(['loan_emi']);
  await expect(star).toHaveAttribute('aria-pressed', 'true');
  await expect(star).toHaveAttribute('aria-label', 'Remove from favorites');
  await expect(page.locator('#favcount')).toHaveText('1');
  await expect(star).toBeFocused(); // the page was drawn again; the star that stands in its place has the focus
  await expect(page.locator('#v-tools')).toBeVisible(); // the tile beside it was not opened
  const top = await page.locator('#scroll').evaluate(s => s.scrollTop);
  await page.keyboard.press('Space');
  await expect.poll(async () => (await stored(page)).favorites).toEqual([]);
  await expect(star).toHaveAttribute('aria-pressed', 'false');
  await expect(star).toBeFocused();
  expect(await page.locator('#scroll').evaluate(s => s.scrollTop)).toBe(top); // Space did not scroll the page
  // The star on a tool's own page answers the same keys.
  await goTool(page, 'loan_emi');
  const head = page.locator('#win [data-ok-star="loan_emi"]:visible');
  await expect(head).toHaveCount(1);
  await head.focus();
  await page.keyboard.press('Enter');
  await expect.poll(async () => (await stored(page)).favorites).toEqual(['loan_emi']);
  await expect(head).toHaveAttribute('aria-pressed', 'true');
  await expect(head).toBeFocused();
  expect(await buttonCount(page)).toBeLessThanOrEqual(3);
  expect(problems).toEqual([]);
});

/* ── the ? button says whether its menu is open (legacy app-chrome.spec, the ? menu test) ── */

test('the ? button says its menu is open, and closed again however the menu was closed', async ({ page }) => {
  const problems = await start(page);
  const button = page.locator('#helpbtn'), menu = page.locator('#helpmenu');
  await expect(button).toHaveAttribute('aria-haspopup', 'menu');
  await expect(button).toHaveAttribute('aria-expanded', 'false');
  const open = async () => { await button.click(); await expect(menu).toHaveClass(/on/); await expect(button).toHaveAttribute('aria-expanded', 'true'); };
  const closed = async () => { await expect(menu).not.toHaveClass(/on/); await expect(button).toHaveAttribute('aria-expanded', 'false'); };
  await open();
  await button.click(); // the button itself
  await closed();
  await open();
  await page.keyboard.press('Escape');
  await closed();
  await open();
  await page.locator('#v-start').click({ position: { x: 20, y: 300 } }); // a press outside
  await closed();
  await open();
  await menu.getByRole('menuitem', { name: /Keyboard shortcuts/ }).click(); // a row of the menu
  await closed();
  await page.keyboard.press('Escape');
  await expect(page.locator('#sheet.on')).toHaveCount(0);
  // The Down arrow on the focused button opens it, and Tab out of the menu closes it.
  await button.focus();
  await page.keyboard.press('ArrowDown');
  await expect(button).toHaveAttribute('aria-expanded', 'true');
  await expect(menu.getByRole('menuitem').first()).toBeFocused();
  await page.keyboard.press('Tab');
  await closed();
  expect(problems).toEqual([]);
});

/* ── the action bar's status line is read out (legacy action-dock-placement.spec: the dock's status was
   role="status" aria-live="polite") ── */

test('the action bar’s status line is a polite live region: what a tool says is written once, not again on every redraw', async ({ page }) => {
  const problems = await start(page);
  const status = page.locator('#status');
  await expect(status).toHaveAttribute('role', 'status');
  await expect(status).toHaveAttribute('aria-live', 'polite');
  // Every time the line is given new content, as a screen reader hears it.
  await page.evaluate(() => { window.__said = []; const s = document.querySelector('#status');
    new MutationObserver(records => { for (const r of records) if (r.addedNodes.length) window.__said.push([...r.addedNodes].map(n => n.textContent).join('').trim()); else if (r.type === 'characterData') window.__said.push(r.target.textContent.trim()); })
      .observe(s, { childList: true, characterData: true, subtree: true }); });
  const said = () => page.evaluate(() => window.__said.splice(0));
  await goTool(page, 'pdf_merge');
  await expect(status).toHaveText('Choose 2 PDFs to begin.');
  await page.waitForTimeout(300);
  expect((await said()).filter(words => words === 'Choose 2 PDFs to begin.')).toHaveLength(1);
  // A calculator works its answer out again on each change: each thing it says is said once.
  await goTool(page, 'loan_emi');
  await expect(status).toContainText('Updates as you type');
  await page.waitForTimeout(300);
  // The same words are never written twice running, though the page is drawn more than once as it opens and on every
  // change; words that went and come back are said again.
  const heard = await said();
  const once = words => words.every((w, i) => i === 0 || w !== words[i - 1]);
  expect(once(heard), heard.join(' | ')).toBe(true);
  expect(heard[heard.length - 1]).toBe('Updates as you type · on this Mac');
  for (const amount of ['250000', '260000']) {
    await page.locator('#v-tool input:visible').first().fill(amount);
    await expect(status).toContainText('Updates as you type');
    await page.waitForTimeout(400);
    const words = await said();
    expect(words).toContain('Working it out…');
    expect(words[words.length - 1]).toBe('Updates as you type · on this Mac');
    expect(once(['Updates as you type · on this Mac', ...words]), words.join(' | ')).toBe(true); // what it already said is not said again first
  }
  expect(problems).toEqual([]);
});

/* ── after Esc closes ⌘K the window's keys still answer (seen while porting the shortcuts test, 1 run in 3: the
   focus stayed in the hidden search field, and every key was then taken for typing) ── */

test('Esc closes ⌘K and the focus leaves its field, however fast: ⌥F, ⌥R and typing on Tools answer at once', async ({ page }) => {
  const problems = await start(page, { records: { version: 1, favorites: ['loan_emi'], recents: [], savedResults: [] } });
  const pal = page.locator('#pal'), pin = page.locator('#pin');
  await page.locator('.tbar [data-nav="activity"]').click();
  await expect(page.locator('#v-activity')).toBeVisible();
  // Esc right behind ⌘K, before the field has taken the focus (it takes it a moment after the panel opens).
  await page.keyboard.press('Meta+k');
  await page.keyboard.press('Escape');
  await expect(pal).not.toHaveClass(/on/);
  await page.waitForTimeout(120); // longer than the field waits
  await expect(pin).not.toBeFocused();
  await page.keyboard.press('Alt+f');
  await expect(page.locator('#v-tools h1')).toHaveText('Favorites');
  // Esc once the field has the focus.
  await page.keyboard.press('Meta+k');
  await expect(pin).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(pal).not.toHaveClass(/on/);
  await expect(pin).not.toBeFocused();
  await page.keyboard.press('Alt+r');
  await expect(page.locator('#v-tools h1')).toHaveText('Recent');
  // A press on the scrim closes it the same way, and a letter typed on Tools then starts a search.
  await page.keyboard.press('Meta+k');
  await expect(pin).toBeFocused();
  await page.locator('#scrim').click({ position: { x: 10, y: 400 } });
  await expect(pal).not.toHaveClass(/on/);
  await expect(pin).not.toBeFocused();
  await page.keyboard.type('p');
  await expect(pal).toHaveClass(/on/);
  await expect(pin).toHaveValue('p');
  await page.keyboard.press('Escape');
  await expect(pin).not.toBeFocused();
  expect(problems).toEqual([]);
});

test('closing ⌘K gives the focus back to the control that had it', async ({ page }) => {
  await start(page);
  const pin = page.locator('#pin');
  await page.locator('.tbar [data-nav="tools"]').click();
  const tile = page.locator('#wall .tl').first();
  await tile.focus();
  await page.keyboard.press('Meta+k');
  await expect(pin).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(tile).toBeFocused();
  // Opened with the pointer from the top bar: back to the search button.
  await page.locator('#search').click();
  await expect(pin).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(page.locator('#pal')).not.toHaveClass(/on/);
  await expect(pin).not.toBeFocused();
  expect(await focused(page)).not.toBe('input#pin');
});

/* ── date and time fields show the keyboard focus (legacy focus-consistency.spec "every allowed registry tool … uses a
   visible … focus cue"). WebKit does not match :focus-visible on a date or time field. ── */

test('a date or time field shows the same focus ring as the number beside it, and does not move when it gets it', async ({ page }) => {
  const C = 'Calculators';
  await start(page, { tools: [rec('work_hours', 'Work hours', C), rec('business_days', 'Business days', C)] });
  const ring = field => field.evaluate(el => { const c = getComputedStyle(el), probe = Object.assign(document.createElement('i'), { style: 'color:var(--accent)' }); document.body.append(probe);
    const accent = getComputedStyle(probe).color; probe.remove(); const r = el.getBoundingClientRect();
    return { focused: document.activeElement === el, style: c.outlineStyle, width: c.outlineWidth, accent: c.outlineColor === accent, box: [r.left, r.top, r.width, r.height].map(Math.round).join() }; });
  const shown = async field => {
    await page.evaluate(() => document.activeElement && document.activeElement.blur());
    const before = await ring(field);
    expect(before, 'no ring before the focus').toMatchObject({ focused: false, style: 'none' });
    await field.focus();
    expect(await ring(field)).toEqual({ focused: true, style: 'solid', width: '2px', accent: true, box: before.box });
    // The same after a press with the pointer, as a text field shows it.
    await page.evaluate(() => document.activeElement.blur());
    await field.click({ position: { x: 6, y: 6 } });
    expect(await ring(field)).toMatchObject({ focused: true, style: 'solid', width: '2px', accent: true });
    await page.keyboard.press('Escape'); // a calendar the press may have opened
  };
  await goTool(page, 'work_hours');
  const shift = page.locator('.pl-shift').first();
  await shown(shift.locator('[data-plk="rest"]')); // the number field always showed it
  for (const k of ['date', 'start', 'end']) await shown(shift.locator(`[data-plk="${k}"]`));
  await goTool(page, 'business_days');
  await shown(page.locator('#pl-day'));
  expect(await buttonCount(page)).toBeLessThanOrEqual(3);
});
