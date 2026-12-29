import fs from 'node:fs';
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
      if (cmd === 'app_settings_status' && window.__n[cmd] === undefined) return { setupDone: true, setupVersion: 1 };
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

/* ── the ⌘K field shows it has the focus (legacy focus-consistency.spec "search fields focus their single outer
   border without an inner ring or layout shift") ── */

test('the ⌘K field’s box takes the focus color while the field has the focus, in light and dark, and nothing moves', async ({ page }) => {
  await start(page);
  const pin = page.locator('#pin');
  const look = () => page.evaluate(() => { const box = document.querySelector('#pal .in'), field = document.querySelector('#pin'), c = getComputedStyle(box);
    const probe = Object.assign(document.createElement('i'), { style: 'color:var(--accent);background:var(--line)' }); document.body.append(probe);
    const p = getComputedStyle(probe), accent = p.color, line = p.backgroundColor; probe.remove();
    // Where they are laid out (the panel is still easing in, which is not a move of the field in its box).
    return { edge: c.borderBottomColor === accent ? 'accent' : c.borderBottomColor === line ? 'line' : c.borderBottomColor, width: c.borderBottomWidth, ring: getComputedStyle(field).outlineStyle, shadow: getComputedStyle(field).boxShadow,
      box: [box.offsetLeft, box.offsetTop, box.offsetWidth, box.offsetHeight, field.offsetLeft, field.offsetTop, field.offsetWidth, field.offsetHeight].join() }; });
  for (const colorScheme of ['light', 'dark']) {
    await page.emulateMedia({ colorScheme });
    await expect(page.locator('html')).toHaveAttribute('data-theme', colorScheme);
    await page.keyboard.press('Meta+k');
    await expect(pin).toBeFocused();
    const on = await look();
    expect(on, colorScheme).toMatchObject({ edge: 'accent', width: '1px', ring: 'none', shadow: 'none' }); // one outer edge, no inner ring
    // The focus on a result instead: the box is back to its plain edge, and the same size.
    await pin.evaluate(el => el.blur());
    const off = await look();
    expect(off, colorScheme).toMatchObject({ edge: 'line', width: '1px', box: on.box });
    await page.keyboard.press('Escape');
    await expect(page.locator('#pal')).not.toHaveClass(/on/);
  }
});

/* ── a setting opened from search takes the keyboard focus (legacy general-settings.spec "opening Settings at a row
   scrolls to it, highlights it and focuses its control") ── */

const granted = { permission: 'granted' };
const PERMS = { dictation_microphone_permission: granted, dictation_accessibility_permission: granted, dictation_screen_recording_permission: granted, calendar_permission_status: granted };
const GENERAL = { ...PERMS, app_settings_status: { setupDone: true, setupCompletedAt: '2026-11-03', glass: 'tinted', modelId: 'parakeet_v3' },
  global_desktop_status: { available: true, settings: { enabled: true, openAtLogin: false, shortcuts: {} }, registrationFailures: [] }, finder_open_in_status: true, crash_restart_status: true };
test('a setting opened from ⌘K is picked out and its control has the focus, from another page and from Settings itself', async ({ page }) => {
  const problems = await startSettings(page, { native: GENERAL });
  const find = async (words, row) => {
    await page.keyboard.press('Meta+k');
    await page.locator('#pin').fill(words);
    await expect(page.locator('#presults .res').first()).toContainText(row);
    await page.keyboard.press('Enter');
    await expect(page.locator('#pal')).not.toHaveClass(/on/);
  };
  // From Home: Settings opens at the row, and the row's own control takes the focus.
  await find('restart after a crash', 'Restart after a crash');
  const hit = page.locator('#v-settings .ps-hl');
  await expect(hit).toContainText('Restart after a crash');
  await expect(hit).toBeInViewport();
  const crash = page.locator('#v-settings [data-sk="gen.crash"]');
  await expect(crash).toBeFocused();
  await expect(page.locator('#pin')).not.toBeFocused();
  // Space works it there and then, with no Tab from the top of the window.
  await page.keyboard.press('Space');
  await expect.poll(() => calls(page, 'crash_restart_set')).toEqual([{ enabled: false }]);
  // From Settings itself (another pane): the same.
  await openSettings(page, 'clipboard');
  await find('open at login', 'Open at login');
  await expect(page.locator('#v-settings h1')).toContainText('General');
  await expect(page.locator('#v-settings .ps-hl')).toContainText('Open at login');
  await expect(page.locator('#v-settings [data-sk="desk.openAtLogin"]')).toBeFocused();
  // A row of choices: the chosen one takes it ("dark mode" is one of Theme's keywords).
  await find('dark mode', 'Theme');
  await expect(page.locator('#v-settings .ps-hl')).toContainText('Theme');
  await expect(page.locator('#v-settings .ps-hl [aria-pressed="true"]')).toBeFocused();
  expect(await buttonCount(page)).toBeLessThanOrEqual(3);
  expect(problems).toEqual([]);
});

// Every pane read, so every row is drawn (as in settings-search-real.spec.mjs).
const INDEX = JSON.parse(/window\.OFFICEKIT_SETTINGS_INDEX\s*=\s*(\{[\s\S]*\});\s*$/.exec(fs.readFileSync(new URL('../assets/officekit-settings-index.js', import.meta.url), 'utf8'))[1]);
const ALL = { ...PERMS,
  global_desktop_status: { available: true, registrationFailures: [], settings: { enabled: true, openAtLogin: true, snippetsEnabled: true, launcherEnabled: true, launcherShowApps: true, launcherShowTools: true, launcherShowSnippets: true,
    quickCalculator: true, quickUuid: true, quickPassword: true, quickPasswordLength: 20, quickPasswordSymbols: '!', launcherFilters: {}, windowsEnabled: true, edgeDrag: false, windowGap: 8, windowSkipApps: [], shortcuts: {} } },
  capture_bar_settings: { version: 1, enabled: true, sources: { shortcut: true, folder: true, clipboard: true }, autoAction: { kind: 'none' }, closeAfterSeconds: 60, keepOriginalsDays: 30, corner: 'top-left', trimCopiedText: true, privacy: { maskStyle: 'blur', maskFaces: false, maskBarcodes: false, maskNew: false } },
  quick_controls_status: { desktops: true }, app_settings_status: { setupDone: true, glass: 'clear', temperature: 'auto' }, finder_open_in_status: true, crash_restart_status: false,
  storage_settings_get: {}, agent_helper_status: { available: true, path: '/x' }, agent_settings_read: { settings: { version: 1 }, defaults: { allowed_dirs: ['/d'], output_dir: '/o' } },
  agent_skill_status: { targets: [{ id: 'codex', label: 'Codex', path: '/s', present: true, state: 'not-installed' }] },
  ergonomics_get_state: { settings: { version: 1, corner: 'top-left', reducedMotion: false, quietHours: { enabled: true, startMinutes: 1320, endMinutes: 480 }, breaks: { enabled: true, intervalMinutes: 45, durationSeconds: 120, snoozeMinutes: 5 },
    eyes: { enabled: false, intervalMinutes: 20, durationSeconds: 20, snoozeMinutes: 5 }, water: { enabled: false, intervalMinutes: 60, durationSeconds: 0, snoozeMinutes: 5 }, posture: { enabled: false, dwellSeconds: 20, cooldownMinutes: 5, snoozeMinutes: 5 },
    meetings: { enabled: false, allCalendars: true, calendarIds: [], offerRecording: false } }, nextDue: [], pausedRemainingSeconds: null, motion: { status: 'disabled' }, calendar: { status: 'disabled' }, activitySupported: true },
  dictation_model_status: { model_id: 'parakeet_v3', state: 'ready' }, dictation_model_inventory: [], dictation_hotkey_status: { key: 'left_option', state: 'disabled' },
  speech_coach_status: { settings: { enabled: true, context: 'interview', focus: 'fillers', targetPaceMin: 120, targetPaceMax: 170, placement: 'bottom_left' } }, raw_audio_status: { count: 0, bytes: 0 } };

test('every setting in the list takes the focus when it is opened: its control, its card’s first control, or the row itself', async ({ page }) => {
  test.setTimeout(180000);
  await startSettings(page, { native: ALL, api: { '/api/clipboard/global-settings': route => route.fulfill({ json: { settings: { capture_enabled: true, skip_bundle_ids: [], retention_clips: 500, retention_days: 30 } } }) } });
  const lost = [], at = {};
  for (const e of INDEX.settings) {
    await page.evaluate(() => document.activeElement && document.activeElement.blur());
    await page.evaluate(id => window.__listeners['launcher-open-setting'].forEach(f => f({ payload: { settingId: id } })), e.id);
    await page.locator('#v-settings .ps-hl').first().waitFor({ timeout: 3000 });
    await page.waitForTimeout(100);
    const r = await page.evaluate(() => { const row = document.querySelector('#v-settings .ps-hl'), a = document.activeElement, within = row.matches('h2') ? row.closest('.scard') : row;
      return { ok: within.contains(a), self: a === row, tag: a ? a.tagName.toLowerCase() : '', pressed: a ? a.getAttribute('aria-pressed') : null, usable: !!a && !a.disabled && a.getAttribute('aria-disabled') !== 'true' }; });
    if (!r.ok || !r.usable) lost.push(e.id);
    at[e.id] = r;
    await page.evaluate(() => document.querySelectorAll('#v-settings .ps-hl').forEach(r => r.classList.toggle('ps-hl', false)));
  }
  expect(lost).toEqual([]);
  // A set of choices: the chosen one. A row with nothing to press: the row itself.
  expect(at['general.theme']).toMatchObject({ tag: 'button', pressed: 'true' });
  expect(at['permissions.microphone']).toMatchObject({ self: true });
});

/* ── the arrow keys move between the app tabs of Settings › AI agents (legacy agent-settings.spec "MCP tabs show a
   copy-ready config for the bundled helper and copy it") ── */

test('AI agents: Right and Left arrow move between the app tabs, round and round, and the setting shown follows', async ({ page }) => {
  const HELPER = '/Applications/OfficeKit.app/Contents/Resources/binaries/officekit-media';
  const problems = await startSettings(page, { native: { ...PERMS, agent_helper_status: { available: true, path: HELPER }, agent_skill_status: { targets: [] },
    agent_settings_read: { settings: { version: 1, tools: ['pdf', 'calc'] }, defaults: { allowed_dirs: ['/Users/me/Documents'], output_dir: '/Users/me/OfficeKit Output' } } } });
  await openSettings(page, 'agents');
  const p = pane(page), tab = name => p.locator(`[data-mcp="${name}"]`);
  const chosen = async name => { await expect(tab(name)).toHaveAttribute('aria-selected', 'true'); await expect(p.locator('[role="tab"][aria-selected="true"]')).toHaveCount(1); await expect(tab(name)).toBeFocused(); };
  await expect(p.locator('[role="tab"]')).toHaveText(['Claude Code', 'Claude Desktop', 'Cursor', 'Codex']);
  await expect(p.locator('.mcp')).toHaveText(`claude mcp add officekit -- '${HELPER}' --agent-mcp`);
  await tab('Claude Code').focus();
  await page.keyboard.press('ArrowRight');
  await chosen('Claude Desktop');
  await expect(p.locator('.mcp')).not.toContainText('claude mcp add');
  await page.keyboard.press('ArrowRight');
  await chosen('Cursor');
  await page.keyboard.press('ArrowRight');
  await chosen('Codex');
  await expect(p.locator('.mcp')).toContainText('[mcp_servers.officekit]');
  await page.keyboard.press('ArrowRight'); // from the last, round to the first (the old test's case)
  await chosen('Claude Code');
  await expect(p.locator('.mcp')).toHaveText(`claude mcp add officekit -- '${HELPER}' --agent-mcp`);
  await page.keyboard.press('ArrowLeft'); // and back round
  await chosen('Codex');
  await page.keyboard.press('ArrowLeft');
  await chosen('Cursor');
  // Copy copies what the arrows chose.
  await page.evaluate(() => { window.__copied = []; navigator.clipboard.writeText = async t => { window.__copied.push(t); }; });
  await p.locator('[data-sk="ag.copy"]').click();
  await expect.poll(async () => (await page.evaluate(() => window.__copied)).length).toBe(1);
  expect(await page.evaluate(() => window.__copied[0])).toContain('officekit');
  expect(await buttonCount(page)).toBeLessThanOrEqual(3);
  expect(problems).toEqual([]);
});

/* ── Tools remembers Grid or List and the open group over a reload (legacy tools-page.spec "a category chip filters
   to that category … and the choice is remembered" and "Grid and List switch the layout … and the choice is
   remembered") ── */

test('Tools: List and the open group are still chosen after a reload; back on Grid, the reload opens in Grid', async ({ page }) => {
  const problems = await start(page);
  const kept = () => page.evaluate(() => [localStorage.getItem('officekit.tools.view'), localStorage.getItem('officekit.tools.chip')]);
  const reopen = async () => { await page.reload(); await page.locator('.tbar [data-nav="tools"]').click(); await expect(page.locator('#wall .tl').first()).toBeVisible(); };
  await goGroup(page, 'Money & numbers');
  await page.locator('[data-ok-view="List"]').click();
  await expect(page.locator('[data-ok-view="List"]')).toHaveAttribute('aria-pressed', 'true');
  expect(await kept()).toEqual(['list', 'Money & numbers']);
  await reopen();
  await expect(page.locator('[data-ok-view="List"]')).toHaveAttribute('aria-pressed', 'true');
  await expect(page.locator('#wall h1')).toHaveText('Money & numbers');
  await expect(page.locator('#nav [aria-current="page"]')).toHaveAttribute('data-cat', 'Money & numbers');
  await expect(page.locator('#wall .tl[data-tool="loan_emi"]')).toBeVisible();
  await expect(page.locator('#wall .nl-jobs')).toHaveClass(/list/);
  expect(await buttonCount(page)).toBe(0);
  // Grid is the default: the key goes (as 1.0.190 removed it), the group stays.
  await page.locator('[data-ok-view="Grid"]').click();
  expect(await kept()).toEqual([null, 'Money & numbers']);
  await reopen();
  await expect(page.locator('[data-ok-view="Grid"]')).toHaveAttribute('aria-pressed', 'true');
  await expect(page.locator('#wall h1')).toHaveText('Money & numbers');
  expect(problems).toEqual([]);
});

test('Tools: a group or layout kept by an older build that this one does not have is not followed', async ({ page }) => {
  const problems = await start(page, { storage: { 'officekit.tools.view': 'gallery', 'officekit.tools.chip': 'Calculators' } });
  await page.locator('.tbar [data-nav="tools"]').click();
  await expect(page.locator('#wall .tl').first()).toBeVisible();
  await expect(page.locator('[data-ok-view="Grid"]')).toHaveAttribute('aria-pressed', 'true');
  await expect(page.locator('#wall h1')).not.toHaveText('Calculators');
  await expect(page.locator('#nav [aria-current="page"]')).toHaveCount(1);
  expect(problems).toEqual([]);
});

/* ── first-run setup keeps the focus and the scroll position while it is polled (legacy first-run-setup.spec "the
   model list keeps its scroll position and focus while the download is polled") ── */

// A shell whose download never ends and reports a little more each time it is asked; access is re-read every 1.5 s.
const SETUP = {
  app_settings_status: { setupDone: false, setupVersion: 1 }, app_settings_save: null,
  dictation_microphone_permission: 'fn:(a,w)=>({ permission: w.__mic || "undetermined" })', dictation_accessibility_permission: { permission: 'granted' },
  dictation_screen_recording_permission: { permission: 'granted' }, calendar_permission_status: { permission: 'undetermined' },
  global_desktop_status: { settings: { enabled: false, windowsEnabled: false, openAtLogin: false, shortcuts: {} } }, global_desktop_configure: 'fn:a=>({ settings: a.settings })',
  dictation_hotkey_status: { state: 'disabled', key: 'right_option' },
  dictation_model_status: 'fn:(a,w)=>{ if (w.__prep) w.__asked = (w.__asked || 0) + 1; const f = Math.min(0.9, 0.1 + (w.__asked || 0) * 0.05); return { model_id: "parakeet_v3", state: w.__prep ? "preparing" : "missing", message: "", progress: w.__prep ? { fraction: f, bytes_downloaded: Math.round(f * 155189248), bytes_total: 155189248 } : null }; }',
  dictation_model_select: 'fn:a=>({ model_id: a.modelId, state: "missing", message: "" })',
  dictation_prepare_model: 'fn:(a,w)=>{ w.__prep = true; return new Promise(() => {}); }',
};

test('setup: while a model downloads, Finish keeps the focus and the page stays where it was scrolled; only the progress moves', async ({ page }) => {
  await page.setViewportSize({ width: 1000, height: 520 }); // short enough for the model list to scroll
  const problems = await start(page, { native: SETUP, path: '/?setup=auto' });
  const dialog = page.locator('#setup.on'), body = dialog.locator('.body');
  await dialog.locator('button[data-pgs="2"]').click();
  await dialog.locator('button[data-pgs="3"]').click();
  await expect(dialog.locator('#pg-st')).toHaveText('Download a speech model');
  await dialog.locator('button[data-pgs="dl"]').click();
  const finish = dialog.getByRole('button', { name: 'Finish' }), status = dialog.locator('[data-pgm="t"]');
  await expect(finish).toBeVisible();
  await expect(status).toContainText('Downloading…');
  await body.evaluate(node => { node.scrollTop = node.scrollHeight; });
  const before = await body.evaluate(node => node.scrollTop);
  expect(before).toBeGreaterThan(0);
  await finish.focus();
  // The nodes on screen now: they are the ones still there after the polls.
  await page.evaluate(() => { for (const sel of ['#setup button[data-pgs="done"]', '#setup [data-pgm="t"]', '#setup [role="progressbar"]', '#setup [data-pgmodel]']) document.querySelector(sel).__first = true; });
  const text = await status.textContent(), asked = await page.evaluate(() => window.__asked || 0);
  await expect.poll(() => page.evaluate(() => window.__asked), { timeout: 15000 }).toBeGreaterThanOrEqual(asked + 3);
  await expect(status).not.toHaveText(text); // the progress did move
  expect(await body.evaluate(node => node.scrollTop)).toBe(before);
  await expect(finish).toBeFocused();
  expect(await page.evaluate(() => ['#setup button[data-pgs="done"]', '#setup [data-pgm="t"]', '#setup [role="progressbar"]', '#setup [data-pgmodel]'].map(sel => document.querySelector(sel).__first === true))).toEqual([true, true, true, true]);
  expect(Number(await dialog.locator('[role="progressbar"]').getAttribute('aria-valuenow'))).toBeGreaterThan(10);
  expect(await buttonCount(page)).toBeLessThanOrEqual(3);
  // The press still works on the button that kept the focus.
  await page.keyboard.press('Enter');
  await expect(page.locator('#setup.on')).toHaveCount(0);
  expect(problems).toEqual([]);
});

test('setup: when access turns to Allowed during a poll, the focus stays on the control that had it', async ({ page }) => {
  const problems = await start(page, { native: SETUP, path: '/?setup=auto' });
  const dialog = page.locator('#setup.on'), row = dialog.locator('[data-permission-row="microphone"]'), go = dialog.locator('button[data-pgs="2"]');
  await expect(row.locator('[data-pgallow]')).toBeVisible();
  // Once setup's own re-reading of access is under way (every 1.5 s).
  const reads = () => page.evaluate(() => window.__calls.filter(c => c.command === 'dictation_microphone_permission').length);
  const first = await reads();
  await expect.poll(reads, { timeout: 10000 }).toBeGreaterThanOrEqual(first + 2);
  await go.focus();
  await page.evaluate(() => { window.__mic = 'granted'; });
  await expect(row).toContainText('Allowed', { timeout: 8000 });
  await expect(go).toBeFocused();
  // A control that goes away in the redraw hands the focus to the dialog's main button, not to the page behind.
  await page.evaluate(() => { window.__mic = 'undetermined'; });
  await expect(row.locator('[data-pgallow]')).toBeVisible({ timeout: 8000 });
  await row.locator('[data-pgallow]').focus();
  await page.evaluate(() => { window.__mic = 'granted'; });
  await expect(row).toContainText('Allowed', { timeout: 8000 });
  await expect(go).toBeFocused();
  expect(problems).toEqual([]);
});

// Coming back from System Settings gives the window the focus, and Settings reads access at that moment too. Setup
// shows what was read whoever read it (found while closing the gap above: its poll compared two of its own readings,
// so a change another reader had already taken in was never drawn).
test('setup: access allowed in System Settings shows as Allowed when the window gets the focus back', async ({ page }) => {
  const problems = await start(page, { native: SETUP, path: '/?setup=auto' });
  const dialog = page.locator('#setup.on'), row = dialog.locator('[data-permission-row="microphone"]');
  await expect(row.locator('[data-pgallow]')).toBeVisible();
  const reads = () => page.evaluate(() => window.__calls.filter(c => c.command === 'dictation_microphone_permission').length);
  const first = await reads();
  await expect.poll(reads, { timeout: 10000 }).toBeGreaterThanOrEqual(first + 2);
  await page.evaluate(() => { window.__mic = 'granted'; window.dispatchEvent(new Event('focus')); });
  await expect(row).toContainText('Allowed', { timeout: 8000 });
  await expect(row.locator('[data-pgallow]')).toHaveCount(0);
  expect(problems).toEqual([]);
});

/* ── Clipboard › Skip these apps lists the installed apps to tick, with a search (legacy global-desktop-settings.spec
   "skipped apps save as they are chosen and the bundle-id box stays in step") ── */

const APPS = [{ name: 'Terminal', bundleId: 'com.apple.Terminal' }, { name: 'Safari', bundleId: 'com.apple.Safari' }, { name: '1Password 7', bundleId: 'com.agilebits.onepassword7' },
  { name: 'Broken', bundleId: 'not a bundle id' }, { name: '<img src=x onerror="window.__xss=1">', bundleId: 'com.example.odd' }];
async function startClipboard(page, apps = APPS, store = {}) {
  let py = { capture_enabled: true, expansion_enabled: false, capture_pause: 'off', capture_paused: false, capture_paused_until: null, panel_default_filter: 'text', skip_bundle_ids: ['com.agilebits.onepassword7'], retention_clips: 800, retention_days: 45, ...store };
  const posts = [];
  const problems = await startSettings(page, { native: { ...PERMS, global_desktop_status: { available: true, settings: { enabled: true, shortcuts: {} }, registrationFailures: [], accessibility: 'trusted' },
    quick_controls_status: { desktops: true, clipboardHistory: true, launcher: true }, list_installed_apps: apps }, api: {
    '/api/clipboard/global-settings': async route => {
      if (route.request().method() === 'POST') { const b = route.request().postDataJSON(); posts.push(b); py = { ...py, ...b }; }
      await route.fulfill({ json: { settings: py } }); },
    '/api/clipboard/history*': route => route.fulfill({ json: { clips: [], total: 0 } }),
    '/api/clipboard/snippets*': route => route.fulfill({ json: { snippets: [] } }),
  } });
  await openSettings(page, 'clipboard');
  await pane(page).locator('[data-ps-exp="apps"]').click();
  await expect(pane(page).locator('[data-ps-exp="apps"]')).toHaveAttribute('aria-expanded', 'true');
  return { problems, posts };
}

test('Clipboard: the installed apps are listed to tick, the skipped ones first; a tick saves at once and the chips below stay in step', async ({ page }) => {
  const { problems, posts } = await startClipboard(page);
  const p = pane(page), rows = p.locator('[data-sk="py.skip.app"]'), box = name => p.getByRole('checkbox', { name: `Skip ${name}`, exact: true });
  // The app with an invalid bundle id is not offered; a skipped app is first, then the rest by name.
  await expect(rows).toHaveCount(4);
  await expect(p.locator('.ps-apps')).not.toContainText('Broken');
  await expect(rows.nth(0)).toContainText('1Password 7');
  await expect(rows.nth(0)).toContainText('com.agilebits.onepassword7');
  await expect(box('1Password 7')).toHaveAttribute('aria-checked', 'true');
  await expect(box('Terminal')).toHaveAttribute('aria-checked', 'false');
  // A name is shown as text.
  await expect(rows.nth(1)).toContainText('<img src=x onerror="window.__xss=1">');
  expect(await page.evaluate(() => window.__xss)).toBeUndefined();
  expect(await buttonCount(page)).toBeLessThanOrEqual(3);

  await box('Terminal').click();
  await expect.poll(() => posts.at(-1)).toEqual({ skip_bundle_ids: ['com.agilebits.onepassword7', 'com.apple.Terminal'] });
  await expect(box('Terminal')).toHaveAttribute('aria-checked', 'true');
  await expect(p.locator('.pchip')).toHaveText(['1Password 7×', 'Terminal×']);
  // By the keyboard: Space ticks, and the focus stays on that app's row where it now stands.
  await box('Safari').focus();
  await page.keyboard.press('Space');
  await expect.poll(() => posts.at(-1)).toEqual({ skip_bundle_ids: ['com.agilebits.onepassword7', 'com.apple.Terminal', 'com.apple.Safari'] });
  await expect(box('Safari')).toBeFocused();
  await expect(rows.nth(0)).toContainText('1Password 7');
  await expect(rows.nth(1)).toContainText('Safari');
  await expect(rows.nth(2)).toContainText('Terminal');
  // Removing a chip unticks its row, and unticking a row removes its chip.
  await p.locator('[data-sk="py.skip.rm"][data-v="com.apple.Safari"]').click();
  await expect.poll(() => posts.at(-1)).toEqual({ skip_bundle_ids: ['com.agilebits.onepassword7', 'com.apple.Terminal'] });
  await expect(box('Safari')).toHaveAttribute('aria-checked', 'false');
  await page.keyboard.press('Tab'); // wherever the focus is, Return on the row works too
  await box('Terminal').focus();
  await page.keyboard.press('Enter');
  await expect.poll(() => posts.at(-1)).toEqual({ skip_bundle_ids: ['com.agilebits.onepassword7'] });
  await expect(p.locator('.pchip')).toHaveText(['1Password 7×']);
  // The bundle-id way is still there, and an app added by its id is ticked in the list.
  await p.locator('[data-sk="py.skip.open"]').click();
  await p.locator('[data-sk="py.skip.new"]').fill('com.apple.Safari');
  await p.locator('[data-sk="py.skip.add"]').click();
  await expect.poll(() => posts.at(-1)).toEqual({ skip_bundle_ids: ['com.agilebits.onepassword7', 'com.apple.Safari'] });
  await expect(box('Safari')).toHaveAttribute('aria-checked', 'true');
  expect(await buttonCount(page)).toBeLessThanOrEqual(3);
  expect(problems).toEqual([]);
});

test('Clipboard: the search narrows the installed apps by name or bundle id as it is typed, keeps the focus, and says when nothing matches', async ({ page }) => {
  const { problems, posts } = await startClipboard(page);
  const p = pane(page), rows = p.locator('[data-sk="py.skip.app"]:visible'), search = p.getByRole('searchbox', { name: 'Search installed apps' }), none = p.locator('[data-skn]');
  await expect(search).toHaveAttribute('maxlength', '64');
  await expect(none).toBeHidden();
  await search.click();
  await page.keyboard.type('term');
  await expect(rows).toHaveCount(1);
  await expect(rows).toContainText('Terminal');
  await expect(search).toBeFocused();
  await expect(search).toHaveValue('term');
  await search.fill('SAFARI'); // any case
  await expect(rows).toHaveText([/Safari/]);
  await search.fill('agilebits'); // by bundle id
  await expect(rows).toHaveText([/1Password 7/]);
  await search.fill('zzz');
  await expect(rows).toHaveCount(0);
  await expect(none).toHaveText('No installed app matches.');
  // A tick made while searching saves, and the search stays as typed.
  await search.fill('com.apple');
  await expect(rows).toHaveCount(2);
  await p.getByRole('checkbox', { name: 'Skip Terminal', exact: true }).click();
  await expect.poll(() => posts.at(-1)).toEqual({ skip_bundle_ids: ['com.agilebits.onepassword7', 'com.apple.Terminal'] });
  await expect(search).toHaveValue('com.apple');
  await expect(rows).toHaveCount(2);
  await search.fill('');
  await expect(rows).toHaveCount(4);
  await expect(none).toBeHidden();
  expect(posts.length).toBe(1); // typing in the search saves nothing
  expect(problems).toEqual([]);
});

test('Clipboard: when the apps cannot be listed the page says so and the bundle-id way still works', async ({ page }) => {
  const { posts } = await startClipboard(page, 'fn:()=>{ throw "no"; }');
  const p = pane(page);
  await expect(p.locator('[data-sk="py.skip.app"]')).toHaveCount(0);
  await expect(p.locator('[data-skn]')).toHaveText('Installed apps could not be listed. Use “Add an app…” below.');
  await expect(p.getByRole('searchbox', { name: 'Search installed apps' })).toHaveCount(0);
  await p.locator('[data-sk="py.skip.open"]').click();
  await p.locator('[data-sk="py.skip.new"]').fill('com.apple.Terminal');
  await p.locator('[data-sk="py.skip.add"]').click();
  await expect.poll(() => posts.at(-1)).toEqual({ skip_bundle_ids: ['com.agilebits.onepassword7', 'com.apple.Terminal'] });
});

test('Clipboard: with 64 apps skipped, ticking one more is refused in words and nothing is saved', async ({ page }) => {
  const full = Array.from({ length: 64 }, (_, i) => `com.example.app${i}`);
  const { posts } = await startClipboard(page, APPS, { skip_bundle_ids: full });
  const p = pane(page);
  await p.getByRole('checkbox', { name: 'Skip Terminal', exact: true }).click();
  await expect(page.locator('#v-settings .sk-status')).toHaveText('Skip at most 64 apps.');
  await expect(p.getByRole('checkbox', { name: 'Skip Terminal', exact: true })).toHaveAttribute('aria-checked', 'false');
  expect(posts).toEqual([]);
});

/* ── a Tools tile that opens Settings says so (legacy general-settings.spec "the tool catalogue labels Mac features
   and its search lists matching settings first") ── */

test('Tools: the Launcher tile reads "Mac feature · opens in Settings" in Grid and in List, and its press opens Settings › Launcher', async ({ page }) => {
  const problems = await start(page, { tools: [rec('global_launcher', 'Launcher', 'Developer Tools'), rec('loan_emi', 'Loan EMI', 'Calculators'), rec('clipboard_manager', 'Clipboard', 'Developer Tools')] });
  await page.locator('.tbar [data-nav="tools"]').click();
  const tile = page.locator('#wall .tl[data-tool="global_launcher"]');
  // Whichever group of Tools holds it.
  for (const group of await page.locator('#nav [data-cat]').evaluateAll(all => all.map(b => b.dataset.cat))) { await goGroup(page, group); if (await tile.count()) break; }
  await expect(tile).toBeVisible();
  const line = tile.locator('.nm > span');
  await expect(line).toHaveText('Mac feature · opens in Settings');
  await expect(line).toBeVisible();
  await expect(tile).toHaveAccessibleName(/Mac feature · opens in Settings/);
  // A tool with a page of its own, in the same group, keeps its own line.
  await expect(page.locator('#wall .tl[data-tool="clipboard_manager"] .nm > span')).not.toHaveText('Mac feature · opens in Settings');
  await page.locator('[data-ok-view="List"]').click();
  await expect(line).toHaveText('Mac feature · opens in Settings');
  await expect(line).toBeVisible();
  expect(await buttonCount(page)).toBe(0);
  await tile.click();
  await expect(page.locator('#v-settings')).toBeVisible();
  await expect(page.locator('#v-settings .snav [aria-current="page"]')).toHaveText(/Launcher/);
  expect(problems).toEqual([]);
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
