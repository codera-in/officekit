import { expect, test } from '@playwright/test';
import { routeAuthenticatedApi } from './authenticated-app.mjs';
import { goTool } from './go-tool.mjs';
import { stubNativeLicense } from './license-state.mjs';

// Visible keyboard focus in the new window, in both themes (the old page's version was
// legacy/ui-tests/focus-consistency.spec.mjs; keys and Tab order are ui-tests/keyboard-real.spec.mjs).
// A text field must show that it has focus (its own or its box's border, outline or ring changes) and must not change
// size; a button, a checkbox and a slider must draw a focus ring when reached by the keyboard.
// Left out, and listed under Gaps in docs/parity/test-migration/browser-shell-settings-system.md: the ⌘K search field
// (no cue of its own) and the date and time fields of the day calculators (.pl-in), whose ring WebKit never draws.
async function start(page) {
  const problems = [];
  page.on('pageerror', e => problems.push(e.message));
  await stubNativeLicense(page, 'active');
  await routeAuthenticatedApi(page);
  await page.goto('/');
  await expect(page.locator('#v-start')).toBeVisible();
  await expect(page.locator('#nav [data-cat]').first()).toBeAttached();
  await page.addStyleTag({ content: '*,*::before,*::after{transition:none!important;animation:none!important}' }); // focus styles fade in; measure the end state
  return problems;
}
const theme = (page, t) => page.evaluate(t => { document.documentElement.dataset.theme = t; }, t);
// For every visible text field under `root`: what changes when it takes focus. `cue` is true when the field or the box
// around it (.input, or the nearest label) looks different focused; `shifted` when its size changed.
const measure = (page, root) => page.evaluate(async root => {
  const scope = document.querySelector(root);
  if (!scope) return [];
  const closed = [...scope.querySelectorAll('details:not([open])')]; // a field inside a closed section is measured with it open
  for (const d of closed) d.open = true;
  const look = el => { const s = getComputedStyle(el); return [s.outlineStyle === 'none' || parseFloat(s.outlineWidth) === 0 ? 'none' : `${s.outlineStyle} ${s.outlineColor}`, s.boxShadow, s.borderTopColor, s.borderBottomColor, s.backgroundColor].join('|'); };
  const fields = [...scope.querySelectorAll('input:not([type=checkbox]):not([type=radio]):not([type=range]):not([type=color]):not([type=file]):not([type=hidden]):not([type=date]):not([type=time]), select, textarea')]
    .filter(f => f.getClientRects().length && !f.disabled && !f.readOnly && getComputedStyle(f).visibility !== 'hidden' && !f.closest('[inert]') && !f.matches('.sr-only') && f.getBoundingClientRect().width > 4);
  const out = [];
  if (document.activeElement) document.activeElement.blur();
  for (const [i, f] of fields.entries()) {
    const hosts = [f, f.closest('.input'), f.parentElement, f.parentElement && f.parentElement.parentElement].filter(Boolean);
    const before = hosts.map(look), size = f.getBoundingClientRect();
    f.focus({ preventScroll: true });
    const after = hosts.map(look), now = f.getBoundingClientRect();
    out.push({ id: f.id || f.getAttribute('aria-label') || f.name || `${f.tagName.toLowerCase()}-${i}`, focused: document.activeElement === f,
      cue: after.some((a, n) => a !== before[n]), shifted: Math.abs(size.width - now.width) > 0.5 || Math.abs(size.height - now.height) > 0.5 });
    f.blur();
  }
  for (const d of closed) d.open = false;
  return out;
}, root);
const bad = rows => rows.filter(r => !r.focused || !r.cue || r.shifted);

test('⌘K puts the caret in the search field, which keeps its size and draws no second ring, in both themes', async ({ page }) => {
  const problems = await start(page);
  for (const t of ['light', 'dark']) {
    await theme(page, t);
    await page.keyboard.press('Meta+k');
    await expect(page.locator('#pin')).toBeFocused();
    const rows = await measure(page, '#pal');
    expect(rows.map(r => r.id), t).toEqual(['pin']);
    expect(rows.map(r => [r.focused, r.shifted]), t).toEqual([[true, false]]);
    expect(await page.locator('#pin').evaluate(e => getComputedStyle(e).outlineStyle), t).toBe('none');
    await page.locator('#pin').focus();
    await page.keyboard.press('Escape');
    await expect(page.locator('#pal')).not.toHaveClass(/on/);
  }
  expect(problems).toEqual([]);
});

test('buttons, tabs, a checkbox and a slider reached by the keyboard draw a focus ring, in both themes', async ({ page }) => {
  await start(page);
  await goTool(page, 'password_generator');
  await expect(page.locator('#v-tool input[type=range]').first()).toBeVisible();
  for (const t of ['light', 'dark']) {
    await theme(page, t);
    await page.keyboard.press('Tab'); // WebKit shows focus rings once the keyboard is in use
    for (const sel of ['.tbar [data-nav="start"]', '.tbar [data-nav="tools"]', '.tbar [data-nav="activity"]', '#search', '#helpbtn', '.tbar [data-nav="settings"]', '#backbtn',
      '#v-tool input[type=range]', '#v-tool [role=checkbox]', '#v-tool [role=tab]', '#abar .btn:not([hidden]):not([disabled])']) {
      const el = page.locator(sel).first();
      await el.focus();
      await expect(el, `${sel} ${t}`).toBeFocused();
      const ring = await el.evaluate(e => { const s = getComputedStyle(e); return (s.outlineStyle !== 'none' && parseFloat(s.outlineWidth) > 0) || s.boxShadow !== 'none'; });
      expect(ring, `${sel} ${t}`).toBe(true);
    }
  }
});

test('every text field on Home, Settings and every tool shows its focus without changing size, in both themes', async ({ page }) => {
  test.setTimeout(420_000);
  await start(page);
  const failures = [];
  const check = async (where, root) => {
    for (const t of ['light', 'dark']) {
      await theme(page, t);
      let rows = bad(await measure(page, root));
      if (rows.length) { await page.waitForLoadState('networkidle'); rows = bad(await measure(page, root)); } // a page still drawing itself is measured again, once
      for (const r of rows) failures.push(`${where} (${t}): ${r.id}${r.focused ? '' : ' cannot take focus'}${r.cue ? '' : ' shows no focus'}${r.shifted ? ' changes size' : ''}`);
    }
  };
  await check('Home', '#v-start');
  await page.locator('.tbar [data-nav="settings"]').click();
  for (const p of await page.locator('#v-settings [data-set]').evaluateAll(all => all.map(b => b.dataset.set))) {
    await page.locator(`#v-settings [data-set="${p}"]`).click();
    await expect(page.locator('#v-settings h1')).toBeVisible();
    await check(`Settings › ${p}`, '#v-settings');
  }
  const ids = await page.evaluate(async () => (await (await fetch('/api/tools/search?q=')).json()).tools.map(t => t.id));
  expect(ids.length).toBeGreaterThan(100);
  let opened = 0;
  for (const id of ids) {
    await page.evaluate(tool => { const b = Object.assign(document.createElement('button'), { hidden: true }); b.dataset.tool = tool; document.querySelector('#win').append(b); b.click(); b.remove(); }, id);
    if (!(await page.locator('#v-tool.on, #v-settings.on').count())) continue;
    opened += 1;
    await check(id, await page.locator('#v-tool.on').count() ? '#v-tool' : '#v-settings');
    if (await page.locator('#sheet.on').count()) await page.keyboard.press('Escape');
  }
  expect(opened).toBeGreaterThan(100);
  expect(failures).toEqual([]);
});
