import { expect, test } from '@playwright/test';
import { buttonCount, openApp, rec, serveCatalogue } from './catalogue-real.mjs';
import { goTool, licenceRow } from './go-tool.mjs';
import { stubNativeLicense } from './license-state.mjs';

// The window's action links are anchors with no href, answered by one click listener: "Get a key", "Activate", "Now",
// "+ Add time zone", "License details". ui/data/keys.js makes each a control for the keyboard and VoiceOver (a button
// in the Tab order; Return and Space send the click the pointer sends), for the window's own markup and for everything
// drawn later, and keeps focus in the dialog (#sheet) while it is open. The real bundle and the real API answer.
const TOOLS = [rec('timestamp_converter', 'Timestamp', 'Developer & network'), rec('pdf_merge', 'Merge PDFs', 'PDF & Documents')];
async function start(page, state = 'active') {
  await stubNativeLicense(page, state);
  await page.addInitScript(() => {
    const invoke = window.__TAURI__.core.invoke;
    window.__TAURI__.core.invoke = (c, a) => c === 'officekit_api_token' ? Promise.resolve('0123456789abcdef0123456789abcdef') : c === 'officekit_api_origin' ? Promise.resolve('http://127.0.0.1:8000') : invoke(c, a);
  });
  await serveCatalogue(page, { tools: TOOLS });
  return openApp(page);
}
const focused = page => page.evaluate(() => { const a = document.activeElement; return a && a !== document.body ? `${a.tagName.toLowerCase()}${a.id ? `#${a.id}` : ''}${[...a.attributes].filter(x => /^data-(act|dvt|nav)$/.test(x.name)).map(x => `[${x.name}=${x.value}]`).join('')}` : ''; });
// Tab, as a person presses it, until `want` has focus: whether it is reached at all is the question.
async function tabTo(page, want, max = 80) {
  const seen = [];
  for (let i = 0; i < max; i++) {
    await page.keyboard.press('Tab');
    const at = await focused(page); seen.push(at);
    if (at === want) return seen;
  }
  throw new Error(`Tab never reached ${want}; it stopped on: ${[...new Set(seen)].join(' ')}`);
}
const says = (page, sel) => page.locator(sel).first().evaluate(e => ({ role: e.getAttribute('role'), tab: e.getAttribute('tabindex'), href: e.hasAttribute('href'), own: e.hasAttribute('data-ok-key') }));

test('a locked Mac: Tab reaches Get a key and Activate, and Return and Space press them', async ({ page }) => {
  const problems = await start(page, 'locked');
  await page.locator('.tbar [data-nav="tools"]').click(); // Home says where a key goes itself; every other page has the link
  await expect(page.locator('#getkey')).toBeVisible();
  expect(await says(page, '#getkey')).toEqual({ role: 'button', tab: '0', href: false, own: true });
  await tabTo(page, 'a#getkey[data-act=activate]');
  // The ring every focused control has (base.css :focus-visible), on the link too.
  expect(await page.locator('#getkey').evaluate(e => { const s = getComputedStyle(e); return e.matches(':focus-visible') && s.outlineStyle === 'solid' && parseFloat(s.outlineWidth) >= 2; })).toBe(true);
  await page.keyboard.press('Enter');
  await expect(page.locator('#v-activate')).toBeVisible();
  // A locked tool's own line, drawn when its page opens: "Activate", pressed with Space.
  await page.keyboard.press('Escape');
  await goTool(page, 'pdf_merge');
  const activate = page.locator('#v-tool .freeline [data-act="activate"]');
  await expect(activate).toBeVisible();
  expect(await says(page, '#v-tool .freeline [data-act="activate"]')).toEqual({ role: 'button', tab: '0', href: false, own: true });
  await activate.focus();
  await page.keyboard.press('Space');
  await expect(page.locator('#v-activate')).toBeVisible();
  expect(problems).toEqual([]);
});

test('a tool page: its links are in the Tab order, Return and Space press them once, and Space does not scroll', async ({ page }) => {
  const problems = await start(page);
  await page.setViewportSize({ width: 1100, height: 520 });
  await goTool(page, 'timestamp_converter');
  await expect(page.locator('[data-dvt="add"]')).toBeVisible();
  await page.locator('#dvt-in').focus();
  const stops = await tabTo(page, 'a[data-dvt=add]');
  expect(stops).not.toContain('a[data-dvt=now]'); // "Now" comes before the field Tab started from
  await page.keyboard.press('Enter');
  await expect(page.locator('#dvt-zone')).toBeFocused();
  await page.keyboard.press('Escape');
  // Space on "Now": pressed once (one new time), and the page stays where it is.
  await page.locator('#dvt-in').fill('1700000000');
  await expect(page.locator('#dvt-out')).toContainText('1700000000');
  const scroll = page.locator('#scroll');
  await scroll.evaluate(e => { e.scrollTop = 40; });
  const top = await scroll.evaluate(e => e.scrollTop);
  await page.evaluate(() => { window.__clicks = 0; document.addEventListener('click', e => { if (e.target.closest('[data-dvt="now"]')) window.__clicks++; }, true); });
  await page.locator('[data-dvt="now"]').focus();
  await page.keyboard.press('Space');
  await expect(page.locator('#dvt-in')).not.toHaveValue('1700000000');
  expect(await page.evaluate(() => window.__clicks)).toBe(1);
  expect(await scroll.evaluate(e => e.scrollTop)).toBe(top);
  // ⌘↩ stays the page's own shortcut, and a held key does not press again.
  await page.locator('[data-dvt="now"]').focus();
  await page.keyboard.press('Meta+Enter');
  expect(await page.evaluate(() => window.__clicks)).toBe(1);
  // The links are not buttons to the button limit: only .btn counts (AGENTS.md, Button Limit).
  expect(await page.locator('#win [role="button"][data-ok-key]:visible').count()).toBeGreaterThan(1);
  expect(await buttonCount(page)).toBe(await page.locator('#win .abar.on .btn:visible, #v-tool .btn:visible').count());
  expect(await buttonCount(page)).toBeLessThanOrEqual(3);
  expect(problems).toEqual([]);
});

test('a link put in later is a control at once; a disabled one is passed over; one with its own keys is left alone', async ({ page }) => {
  const problems = await start(page);
  await page.evaluate(() => {
    window.__got = [];
    const box = document.createElement('p'); box.id = 'late';
    box.innerHTML = '<a class="link" id="late-a">Late</a> <a class="link" id="late-off" aria-disabled="true">Off</a> <a class="link" id="late-own" role="button" tabindex="0">Own</a> <span id="late-role" role="checkbox" aria-checked="false">Check</span> <a id="late-href" href="#x">Real</a> <button id="late-btn" role="menuitem">Button</button>';
    document.querySelector('#v-start').prepend(box);
    box.addEventListener('click', e => { window.__got.push(e.target.id); e.preventDefault(); });
  });
  const attrs = id => page.locator(`#${id}`).evaluate(e => [e.getAttribute('role'), e.getAttribute('tabindex'), e.hasAttribute('data-ok-key')]);
  await expect.poll(() => attrs('late-a')).toEqual(['button', '0', true]);
  expect(await attrs('late-off')).toEqual(['button', '-1', true]);
  expect(await attrs('late-own')).toEqual(['button', '0', false]);
  expect(await attrs('late-role')).toEqual(['checkbox', '0', true]);
  expect(await attrs('late-href')).toEqual([null, null, false]);
  expect(await attrs('late-btn')).toEqual(['menuitem', null, false]);
  for (const [id, key] of [['late-a', 'Enter'], ['late-a', 'Space'], ['late-role', 'Space'], ['late-own', 'Enter'], ['late-off', 'Enter']]) {
    await page.locator(`#${id}`).evaluate(e => e.focus());
    await page.keyboard.press(key);
  }
  expect(await page.evaluate(() => window.__got)).toEqual(['late-a', 'late-a', 'late-role']);
  // Enabled later, it joins the Tab order and answers.
  await page.locator('#late-off').evaluate(e => e.removeAttribute('aria-disabled'));
  await expect.poll(() => attrs('late-off')).toEqual(['button', '0', true]);
  await page.locator('#late-off').focus(); await page.keyboard.press('Enter');
  expect(await page.evaluate(() => window.__got.at(-1))).toBe('late-off');
  // Cheap: 3,000 links put in at once are taken on in one pass over what was added, well inside a frame or two.
  const took = await page.evaluate(async () => {
    const box = document.createElement('div'); box.hidden = true;
    box.innerHTML = Array.from({ length: 3000 }, (_, i) => `<p><a class="link" data-n="${i}">x</a></p>`).join('');
    const t = performance.now(); document.querySelector('#v-start').append(box);
    await Promise.resolve(); await new Promise(r => setTimeout(r, 0));
    const ms = performance.now() - t, done = box.querySelectorAll('a[data-ok-key][tabindex="0"]').length; box.remove();
    return { ms, done };
  });
  expect(took.done).toBe(3000);
  expect(took.ms).toBeLessThan(250);
  expect(problems).toEqual([]);
});

test('the dialog takes focus, keeps Tab inside, leaves the window behind it inert, and gives focus back when it closes', async ({ page }) => {
  const problems = await start(page);
  const row = await licenceRow(page);
  const link = row.locator('[data-act="licence"]');
  await link.focus();
  await page.keyboard.press('Enter');
  const sheet = page.locator('#sheet.on');
  await expect(sheet).toBeVisible();
  const inside = () => page.evaluate(() => document.querySelector('#sheet').contains(document.activeElement) && document.activeElement !== document.body);
  await expect.poll(inside).toBe(true);
  // The dialog itself has focus (VoiceOver reads it; no button is under a Return still on its way), with no ring of its own.
  expect(await page.evaluate(() => { const s = document.querySelector('#sheet'); return [document.activeElement === s, getComputedStyle(s).outlineStyle]; })).toEqual([true, 'none']);
  expect(await page.evaluate(() => [document.querySelector('#win').inert, document.querySelector('#scrim').inert, document.querySelector('#sheet').inert])).toEqual([true, false, false]);
  // Tab and Shift+Tab go round inside it, however often.
  const stops = await page.evaluate(() => [...document.querySelectorAll('#sheet a[href],#sheet button,#sheet input,#sheet select,#sheet textarea,#sheet [tabindex]')].filter(e => e.getClientRects().length && e.getAttribute('tabindex') !== '-1' && !e.disabled).length);
  expect(stops).toBeGreaterThan(0);
  const seen = new Set();
  for (let i = 0; i < stops * 2 + 3; i++) { await page.keyboard.press('Tab'); expect(await inside()).toBe(true); seen.add(await page.evaluate(() => document.activeElement.outerHTML.slice(0, 80))); }
  expect(seen.size).toBe(stops);
  for (let i = 0; i < stops + 2; i++) { await page.keyboard.press('Shift+Tab'); expect(await inside()).toBe(true); }
  // Escape closes it, as before; focus is back on the link that opened it, and the window answers again.
  await page.keyboard.press('Escape');
  await expect(page.locator('#sheet.on')).toHaveCount(0);
  await expect(link).toBeFocused();
  expect(await page.evaluate(() => document.querySelector('#win').inert)).toBe(false);
  // Opened by a click, and one sheet taking another's place: focus is inside each time.
  await link.click();
  await expect.poll(inside).toBe(true);
  await page.evaluate(() => { const s = document.querySelector('#sheet'); s.innerHTML = '<h2>Second</h2><div class="acts"><button class="btn" data-act="close">Close</button></div>'; });
  await expect.poll(inside).toBe(true);
  await page.keyboard.press('Tab');
  await expect(page.locator('#sheet [data-act="close"]')).toBeFocused();
  expect(await buttonCount(page)).toBeLessThanOrEqual(3);
  await page.keyboard.press('Enter');
  await expect(page.locator('#sheet.on')).toHaveCount(0);
  expect(await page.evaluate(() => document.querySelector('#win').inert)).toBe(false);
  expect(problems).toEqual([]);
});
