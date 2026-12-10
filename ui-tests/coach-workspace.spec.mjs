import { test, expect } from '@playwright/test';

const empty = { open: true, state: 'listening', checksAvailable: true, wordCount: 0, parts: [], fixes: [], paceWpm: null };
const withFixes = {
  open: true, state: 'checking', checksAvailable: true, wordCount: 21, paceWpm: 142,
  parts: [
    { text: 'We ', fixId: null, suggestion: null },
    { text: 'buyed', fixId: 1, suggestion: 'bought' },
    { text: ' fruit and the ', fixId: null, suggestion: null },
    { text: 'prices is', fixId: 2, suggestion: 'prices are' },
    { text: ' low', fixId: null, suggestion: null }
  ],
  fixes: [
    { id: 1, quote: 'buyed', suggestion: 'bought', hint: 'Irregular past tense', category: 'Grammar', patternId: 'grammar.tense' },
    { id: 2, quote: 'prices is', suggestion: 'prices are', hint: 'Subject–verb agreement', category: 'Grammar', patternId: 'grammar.subject_verb' }
  ]
};
const irregularRule = { id: 'grammar.irregular_past', title: 'Irregular past tense', rule: 'Some common verbs do not add -ed in the past. They change form instead: buy → bought, go → went, eat → ate.', wrong: 'We buyed fruit.', right: 'We bought fruit.' };
const subjectVerbRule = { id: 'grammar.subject_verb', title: 'Subject–verb agreement', rule: 'A plural subject takes a plural verb (are, were, have). Only a singular subject takes is, was or has.', wrong: 'The prices is low.', right: 'The prices are low.' };
const withRules = { ...withFixes, fixes: [{ ...withFixes.fixes[0], rule: irregularRule }, { ...withFixes.fixes[1], rule: subjectVerbRule }, { id: 3, quote: 'teh', suggestion: 'the', hint: 'A wording slip', category: 'Grammar', patternId: 'grammar.harper', rule: null }] };
const unavailable = { open: true, state: 'unavailable', checksAvailable: false, wordCount: 8, paceWpm: null, parts: [{ text: 'We went to the market early today.', fixId: null, suggestion: null }], fixes: [] };

async function openWorkspace(page, snapshot, extra = {}) {
  await page.addInitScript(({ snapshot, extra }) => {
    window.__calls = [];
    window.__snapshot = snapshot;
    window.__clipboard = '';
    Object.defineProperty(navigator, 'clipboard', { value: { writeText: async text => { window.__clipboard = text; } }, configurable: true });
    window.__TAURI__ = { core: { invoke: async (command, args = {}) => {
      window.__calls.push({ command, args });
      if (command === 'coach_workspace_snapshot') return window.__snapshot;
      if (command === 'coach_workspace_corrected_text') return 'We bought fruit and the prices are low';
      if (command === 'coach_workspace_dismiss') {
        window.__snapshot = { ...window.__snapshot, fixes: window.__snapshot.fixes.filter(f => f.id !== args.fixId) };
        return window.__snapshot;
      }
      if (command === 'coach_workspace_done') return null;
      if (command === 'coach_workspace_open_apple_intelligence') return null;
      if (command === 'coach_workspace_clear') {
        window.__snapshot = { ...window.__snapshot, state: 'listening', wordCount: 0, parts: [], fixes: [], paceWpm: null };
        return window.__snapshot;
      }
      throw new Error(`unexpected command ${command}`);
    } } };
    if (extra.captureLongTimers) {
      const nativeSetTimeout = window.setTimeout.bind(window);
      const nativeClearTimeout = window.clearTimeout.bind(window);
      const timers = new Map();
      let timerId = 0;
      window.__longTimerAdds = 0;
      window.__longTimerClears = 0;
      window.setTimeout = (callback, delay, ...args) => {
        if (delay >= 60000) {
          const id = ++timerId;
          timers.set(id, () => callback(...args));
          window.__longTimerAdds += 1;
          return id;
        }
        return nativeSetTimeout(callback, delay, ...args);
      };
      window.clearTimeout = id => {
        if (timers.delete(id)) { window.__longTimerClears += 1; return; }
        nativeClearTimeout(id);
      };
      window.__fireLongTimer = async () => {
        const callbacks = [...timers.values()];
        timers.clear();
        for (const callback of callbacks) await callback();
      };
    }
    Object.assign(window, extra);
  }, { snapshot, extra });
  await page.setViewportSize({ width: 420, height: 640 });
  await page.goto('/assets/coach-workspace.html');
}

// ⋯ is a row action (approved mock): it is not one of the counted buttons.
// Items inside an open ⋯ menu are menu entries, not page buttons.
const countedButtons = page => page.locator('button:visible:not(.row-act):not(.dismiss):not([role="menuitem"])');
async function openMore(page) {
  await page.locator('#ws-more').click();
  await expect(page.locator('#ws-more')).toHaveAttribute('aria-expanded', 'true');
}

test('just opened: explains what will happen, nothing to fix, copy disabled, two buttons', async ({ page }) => {
  await openWorkspace(page, empty);
  await expect(page.getByRole('heading', { name: 'Live Workspace' })).toBeVisible();
  await expect(page.locator('#ws-state')).toHaveText('Listening · speak naturally');
  await expect(page.locator('#ws-box')).toContainText('Your words appear here as you speak. Fixes show up right on your words.');
  // One panel (variant B, approved 2026-12-10): no Improvements list, and no rule key before any fix.
  await expect(page.locator('#ws-list')).toHaveCount(0);
  await expect(page.locator('#ws-key')).toBeHidden();
  await expect(page.locator('#ws-summary')).toHaveText('');
  await expect(countedButtons(page)).toHaveCount(2);
  await expect(page.getByRole('button', { name: 'Copy', exact: true })).toBeDisabled();
  await expect(page.getByRole('button', { name: 'Done' })).toBeEnabled();
  // Auto-clear starts at 2 minutes (approved 2026-12-05).
  await expect(page.getByLabel('Auto-clear')).toHaveValue('2');
  await expect(page.getByText('Stays on this Mac · cleared by Clear, selected timer or close')).toBeVisible();
});

test('each fix is drawn on its words with a numbered rule, and the key names each rule once without an example', async ({ page }) => {
  await openWorkspace(page, withRules);
  const fixes = page.locator('#ws-box .fx');
  // "teh" is not in the transcript the snapshot marked, so it is not drawn inline; it still counts in the key (SC-2).
  await expect(fixes).toHaveCount(2);
  await expect(page.locator('#ws-box')).not.toContainText('teh');
  await expect(fixes.nth(1).locator('s')).toHaveText('prices is');
  await expect(fixes.nth(1).locator('em')).toHaveText('prices are');
  await expect(fixes.nth(1).locator('sup')).toHaveText('2');
  await expect(fixes.nth(1)).toHaveAttribute('aria-label', 'Fix: prices is → prices are (Subject–verb agreement)');
  await expect(fixes.nth(1).locator('s')).toHaveCSS('text-decoration-line', 'line-through');
  const key = page.locator('#ws-key li');
  await expect(key).toHaveCount(3);
  await expect(key.nth(0).locator('b')).toHaveText('1 Irregular past tense');
  await expect(key.nth(1)).toHaveText('2 Subject–verb agreement · A plural subject takes a plural verb (are, were, have). Only a singular subject takes is, was or has.');
  await expect(key.nth(2)).toHaveText('3 Grammar · A wording slip');
  // The fixed wrong → right example is gone everywhere.
  await expect(page.getByText('The prices is low.')).toHaveCount(0);
  await expect(page.getByText('We buyed fruit.')).toHaveCount(0);
  // Every rule row shows whole (the key does not scroll), and the pad, the key and the bar fit the window.
  expect(await keyLayout(page)).toMatchObject({ keyScrolls: false, rowsWhole: true });
  const layout = await page.evaluate(() => ({ box: document.getElementById('ws-box').getBoundingClientRect().height, doc: document.documentElement.scrollHeight, view: window.innerHeight }));
  expect(layout.box).toBeGreaterThanOrEqual(190);
  expect(layout.doc).toBeLessThanOrEqual(layout.view);
  await expect(countedButtons(page)).toHaveCount(2);
});

// Where Done sits, how tall the panel is, and whether every rule row in the key is whole and in view.
const keyLayout = page => page.evaluate(() => {
  const key = document.getElementById('ws-key');
  const keyBox = key.getBoundingClientRect();
  const rows = [...key.children].map(row => row.getBoundingClientRect());
  return {
    keyScrolls: key.scrollHeight > key.clientHeight + 1,
    rowsWhole: rows.every(row => row.top >= keyBox.top - 1 && row.bottom <= keyBox.bottom + 1),
    lastRowWhole: rows.length > 0 && rows.at(-1).bottom <= keyBox.bottom + 1 && rows.at(-1).top >= keyBox.top - 1,
    pad: document.getElementById('ws-pad').getBoundingClientRect().height,
    panel: document.getElementById('coach-workspace').getBoundingClientRect().height,
    doneTop: document.getElementById('ws-done').getBoundingClientRect().top,
    fade: ['more-above', 'more-below'].filter(name => key.classList.contains(name)),
  };
});

test('Done and Copy stay put and the panel keeps its height as rules arrive', async ({ page }) => {
  await openWorkspace(page, { ...withFixes, fixes: [], parts: [{ text: 'We buyed fruit and the prices is low', fixId: null, suggestion: null }] });
  await expect(page.locator('#ws-key')).toBeHidden();
  const before = await keyLayout(page);
  await page.evaluate(snapshot => { window.__snapshot = snapshot; }, withRules);
  await expect(page.locator('#ws-key li')).toHaveCount(3);
  const after = await keyLayout(page);
  expect(after.doneTop).toBe(before.doneTop);
  expect(after.panel).toBe(before.panel);
  expect(after.pad).toBeLessThan(before.pad);
  expect(after).toMatchObject({ keyScrolls: false, rowsWhole: true, fade: [] });
});

test('many rules: all eight show whole, the pad gives up the room, Done stays put', async ({ page }) => {
  const fixes = Array.from({ length: 8 }, (_, i) => ({ id: i + 1, quote: `w${i}x`, suggestion: `w${i}`, hint: `Hint ${i}`, category: 'Grammar', patternId: 'grammar.harper', rule: null }));
  const parts = fixes.flatMap(fix => [{ text: fix.quote, fixId: fix.id, suggestion: fix.suggestion }, { text: ' and ', fixId: null, suggestion: null }]);
  await openWorkspace(page, { ...withFixes, wordCount: 16, parts: [], fixes: [] });
  const before = await keyLayout(page);
  await page.evaluate(snapshot => { window.__snapshot = snapshot; }, { ...withFixes, wordCount: 16, parts, fixes });
  await expect(page.locator('#ws-key li')).toHaveCount(8);
  const after = await keyLayout(page);
  expect(after).toMatchObject({ keyScrolls: false, rowsWhole: true, fade: [] });
  expect(after.doneTop).toBe(before.doneTop);
  expect(after.pad).toBeGreaterThanOrEqual(200);
  await expect(page.locator('#ws-summary')).toHaveText('8 improvements');
});

test('rules past what fits: the pad keeps its floor, the key scrolls with the newest row whole and a fade above', async ({ page }) => {
  const long = 'A plural subject takes a plural verb (are, were, have). Only a singular subject takes is, was or has.';
  const fixes = Array.from({ length: 24 }, (_, i) => ({ id: i + 1, quote: `w${i}x`, suggestion: `w${i}`, hint: `${long} (${i})`, category: `Rule ${i}`, patternId: 'grammar.harper', rule: null }));
  const parts = fixes.flatMap(fix => [{ text: fix.quote, fixId: fix.id, suggestion: fix.suggestion }, { text: ' and ', fixId: null, suggestion: null }]);
  await openWorkspace(page, { ...withFixes, wordCount: 48, parts: [], fixes: [] });
  const before = await keyLayout(page);
  await page.evaluate(snapshot => { window.__snapshot = snapshot; }, { ...withFixes, wordCount: 48, parts, fixes });
  await expect(page.locator('#ws-key li')).toHaveCount(24);
  await expect.poll(async () => (await keyLayout(page)).fade).toEqual(['more-above']);
  const after = await keyLayout(page);
  expect(after.keyScrolls).toBe(true);
  expect(after.lastRowWhole).toBe(true);
  expect(Math.round(after.pad)).toBeGreaterThanOrEqual(200);
  expect(after.doneTop).toBe(before.doneTop);
  expect(after.panel).toBe(before.panel);
  await expect(page.locator('#ws-key')).toHaveCSS('scroll-snap-type', 'y mandatory');
});

test('Auto-clear remembers the selected delay and clears only after its timer fires', async ({ page }) => {
  await openWorkspace(page, withFixes, { captureLongTimers: true });
  const autoClear = page.getByLabel('Auto-clear');
  // Clear now and Auto-clear sit together in the ⋯ menu.
  await expect(autoClear).toBeHidden();
  await openMore(page);
  await expect(page.getByRole('menuitem', { name: 'Clear now' })).toBeVisible();
  await expect(autoClear).toBeVisible();
  await autoClear.selectOption('5');
  await page.reload();
  await expect(page.getByLabel('Auto-clear')).toHaveValue('5');
  await expect(page.locator('#ws-note')).toHaveText('Stays on this Mac · cleared by Clear, selected timer or close');
  expect(await page.evaluate(() => window.localStorage.getItem('officekit.speechCoach.liveWorkspace.autoClearMinutes'))).toBe('5');
  const clearsBeforeTimer = await page.evaluate(() => window.__calls.filter(call => call.command === 'coach_workspace_clear').length);
  expect(clearsBeforeTimer).toBe(0);
  await page.evaluate(() => {
    window.__snapshot = { ...window.__snapshot, wordCount: 24, parts: [...window.__snapshot.parts, { text: ' again', fixId: null, suggestion: null }] };
  });
  await expect.poll(() => page.evaluate(() => window.__longTimerAdds)).toBe(2);
  expect(await page.evaluate(() => window.__longTimerClears)).toBe(1);
  await page.evaluate(() => window.__fireLongTimer());
  await expect(page.locator('#ws-summary')).toHaveText('');
  await expect(page.locator('#ws-box')).toContainText('Your words appear here as you speak');
  await expect(page.locator('#ws-state')).toHaveText('Listening · speak naturally');
  const clearsAfterTimer = await page.evaluate(() => window.__calls.filter(call => call.command === 'coach_workspace_clear').length);
  expect(clearsAfterTimer).toBe(1);
});

test('the header says the panel is private and drags the whole window, and Not a mistake is a quiet link', async ({ page }) => {
  await openWorkspace(page, withFixes);
  const header = page.locator('.ws header');
  await expect(header).toHaveAttribute('data-tauri-drag-region', '');
  await expect(header).toHaveAttribute('title', 'Drag to move, including to another display');
  await expect(header.locator('.priv')).toHaveText(/Private/);
  await expect(header.locator('.priv')).toHaveAttribute('title', 'Private · hidden from screen sharing');
  await expect(header.locator('.grip')).toBeVisible();
  await page.locator('#ws-box .fx').first().click();
  const dismiss = page.getByRole('link', { name: /Not a mistake: buyed/ });
  await expect(dismiss).toHaveCSS('text-decoration-line', 'none');
  await expect(dismiss).toHaveCSS('font-weight', '400');
  await expect(countedButtons(page)).toHaveCount(2);
});

test('each correction is drawn on the words it fixes, and the transcript text stays whole', async ({ page }) => {
  await openWorkspace(page, withFixes);
  for (const width of [1440, 420]) {
    await page.setViewportSize({ width, height: 900 });
    await expect(page.locator('#ws-state')).toHaveText('Checking the last sentence…');
    await expect(page.locator('#ws-pace')).toHaveText('Pace 142 WPM');
    await expect(page.locator('#ws-box')).toHaveText('We buyed bought1 fruit and the prices is prices are2 low');
    await expect(page.locator('#ws-box .fx')).toHaveCount(2);
    await expect(page.locator('#ws-box .fx s').first()).toHaveText('buyed');
    await expect(page.locator('#ws-box .fx em').first()).toHaveText('bought');
    await expect(page.locator('#ws-summary')).toHaveText('2 improvements');
    await expect(countedButtons(page)).toHaveCount(2);
    // Not a mistake lives in the fix's popover, not on the page.
    await expect(page.getByRole('link', { name: /Not a mistake/ })).toBeHidden();
  }
});

test('Not a mistake removes the fix through the backend', async ({ page }) => {
  await openWorkspace(page, withFixes);
  await page.getByRole('button', { name: 'Fix: buyed → bought (Grammar)' }).click();
  await expect(page.locator('#ws-pop')).toBeVisible();
  await expect(page.locator('#ws-pop-rule')).toContainText('Irregular past tense');
  await page.getByRole('link', { name: 'Not a mistake: buyed' }).click();
  await expect(page.locator('#ws-pop')).toBeHidden();
  await expect(page.locator('#ws-summary')).toHaveText('1 improvement');
  await expect(page.locator('#ws-box .fx')).toHaveCount(1);
  const calls = await page.evaluate(() => window.__calls.filter(c => c.command === 'coach_workspace_dismiss'));
  expect(calls).toEqual([{ command: 'coach_workspace_dismiss', args: { fixId: 1 } }]);
});

test('an inline fix opens its popover from the keyboard, and Escape closes it and returns focus', async ({ page }) => {
  await openWorkspace(page, withFixes);
  const fix = page.getByRole('button', { name: 'Fix: prices is → prices are (Grammar)' });
  await fix.focus();
  await page.keyboard.press('Enter');
  await expect(page.locator('#ws-pop')).toBeVisible();
  await expect(fix).toHaveAttribute('aria-expanded', 'true');
  await expect(page.getByRole('link', { name: 'Not a mistake: prices is' })).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(page.locator('#ws-pop')).toBeHidden();
  await expect(fix).toBeFocused();
  await page.keyboard.press(' ');
  await expect(page.locator('#ws-pop')).toBeVisible();
  // A popover over polling: the same snapshot again does not close it.
  await page.waitForTimeout(1200);
  await expect(page.locator('#ws-pop')).toBeVisible();
  await expect(countedButtons(page)).toHaveCount(2);
});

test('Copy corrected text puts the corrected text on the clipboard only on press', async ({ page }) => {
  await openWorkspace(page, withFixes);
  expect(await page.evaluate(() => window.__clipboard)).toBe('');
  await page.getByRole('button', { name: 'Copy', exact: true }).click();
  await expect(page.locator('#ws-summary')).toHaveText('Copied');
  expect(await page.evaluate(() => window.__clipboard)).toBe('We bought fruit and the prices are low');
});

test('Done asks the backend to close and stop Listen In', async ({ page }) => {
  await openWorkspace(page, withFixes);
  await page.getByRole('button', { name: 'Done' }).click();
  const done = await page.evaluate(() => window.__calls.filter(c => c.command === 'coach_workspace_done').length);
  expect(done).toBe(1);
});

test('grammar checks unavailable never shows zero mistakes', async ({ page }) => {
  await openWorkspace(page, unavailable);
  await expect(page.locator('#ws-state')).toHaveText('Listening · pace and pitch only');
  // Never "0 improvements" when nothing was checked.
  await expect(page.locator('#ws-summary')).toHaveText('');
  await expect(page.locator('#ws-key')).toBeHidden();
  await expect(page.getByRole('button', { name: 'Copy', exact: true })).toBeEnabled();
  await expect(page.getByRole('button', { name: 'Copy', exact: true })).toHaveAttribute('title', 'Copy the text');
  await expect(countedButtons(page)).toHaveCount(2);
});

for (const [status, text, link] of [
  ['off', /Apple Intelligence is turned off.*Basic grammar checks are on/, true],
  ['preparing', /still getting ready.*Basic grammar checks are on/, false],
  ['unsupported', /can't run Apple Intelligence.*Apple Silicon.*macOS 26.*Basic grammar checks are on/, false],
  ['available', null, false]
]) {
  test(`Apple Intelligence ${status}: the panel says so and still counts fixes`, async ({ page }) => {
    await openWorkspace(page, { ...withFixes, appleStatus: status });
    if (text) await expect(page.locator('#ws-warning')).toContainText(text);
    else await expect(page.locator('#ws-warning')).toBeHidden();
    await expect(page.getByRole('link', { name: 'Turn on Apple Intelligence' })).toBeVisible({ visible: link });
    await expect(page.locator('#ws-summary')).toHaveText('2 improvements');
    await expect(countedButtons(page)).toHaveCount(2);
  });
}

test('Turn on Apple Intelligence opens System Settings through the app', async ({ page }) => {
  await openWorkspace(page, { ...withFixes, appleStatus: 'off' });
  await page.getByRole('link', { name: 'Turn on Apple Intelligence' }).click();
  const calls = await page.evaluate(() => window.__calls.filter(c => c.command === 'coach_workspace_open_apple_intelligence').length);
  expect(calls).toBe(1);
});

test('the pad fills the panel, scrolls, and follows the newest words', async ({ page }) => {
  const long = { ...withFixes, wordCount: 200, parts: [{ text: Array.from({ length: 200 }, (_, i) => `word${i}`).join(' '), fixId: null, suggestion: null }], fixes: [] };
  await openWorkspace(page, long);
  const box = page.locator('#ws-box');
  await expect(box).toHaveCSS('overflow-y', 'auto');
  await expect(box).toContainText('word199');
  await expect.poll(() => box.evaluate(el => el.scrollHeight > el.clientHeight && el.scrollHeight - el.scrollTop - el.clientHeight < 24)).toBe(true);
  expect(await box.evaluate(el => el.getBoundingClientRect().height)).toBeGreaterThanOrEqual(190);
  await box.evaluate(el => { el.scrollTop = 0; });
  await page.waitForTimeout(1200);
  expect(await box.evaluate(el => el.scrollTop)).toBe(0);
  // New words while scrolled up: the pad stays put, with no jump pill (not in the approved variant B).
  const grow = word => page.evaluate(next => { window.__snapshot = { ...window.__snapshot, wordCount: window.__snapshot.wordCount + 1, parts: [{ ...window.__snapshot.parts[0], text: `${window.__snapshot.parts[0].text} ${next}` }] }; }, word);
  await grow('word200');
  await expect(box).toContainText('word200');
  expect(await box.evaluate(el => el.scrollTop)).toBe(0);
  await expect(page.locator('#ws-jump')).toHaveCount(0);
  await expect(page.getByText('↓ New')).toHaveCount(0);
  await expect(countedButtons(page)).toHaveCount(2);
  // Scrolling back to the bottom by hand follows the newest words again.
  await box.evaluate(el => { el.scrollTop = el.scrollHeight; });
  await grow('word201 word202 word203 word204 word205 word206 word207 word208 word209 word210 word211 word212');
  await expect(box).toContainText('word212');
  await expect.poll(() => box.evaluate(el => el.scrollHeight - el.scrollTop - el.clientHeight < 24)).toBe(true);
});

test('Clear now appears in the ⋯ menu with text, empties the pad and keeps the panel open', async ({ page }) => {
  await openWorkspace(page, withFixes);
  const clear = page.getByRole('menuitem', { name: 'Clear now' });
  await expect(clear).toBeHidden();
  await openMore(page);
  await expect(clear).toBeVisible();
  await expect(countedButtons(page)).toHaveCount(2);
  await clear.click();
  await expect(page.locator('#ws-box')).toContainText('Your words appear here as you speak');
  await expect(page.locator('#ws-summary')).toHaveText('');
  await expect(clear).toBeHidden();
  const calls = await page.evaluate(() => window.__calls.filter(c => c.command === 'coach_workspace_clear').length);
  expect(calls).toBe(1);
  await expect(countedButtons(page)).toHaveCount(2);
});

test('spoken text is shown as text, never as markup', async ({ page }) => {
  const hostile = { ...empty, wordCount: 3, parts: [{ text: '<img src=x onerror="window.__pwned=1"> hello there', fixId: null, suggestion: null }] };
  await openWorkspace(page, hostile);
  await expect(page.locator('#ws-box')).toContainText('<img src=x');
  expect(await page.evaluate(() => window.__pwned)).toBeUndefined();
  await expect(page.locator('#ws-box img')).toHaveCount(0);
});

test('a hostile quote, suggestion or rule is drawn as text inline and in the key', async ({ page }) => {
  const evil = '<img src=x onerror="window.__pwned=1">';
  const hostile = { ...withFixes, parts: [{ text: 'Say ', fixId: null, suggestion: null }, { text: evil, fixId: 1, suggestion: evil }], fixes: [{ id: 1, quote: evil, suggestion: evil, hint: evil, category: 'Grammar', patternId: 'grammar.harper', rule: null }] };
  await openWorkspace(page, hostile);
  await expect(page.locator('#ws-box .fx s')).toHaveText(evil);
  await expect(page.locator('#ws-key')).toContainText(evil);
  await expect(page.locator('img')).toHaveCount(0);
  expect(await page.evaluate(() => window.__pwned)).toBeUndefined();
});
