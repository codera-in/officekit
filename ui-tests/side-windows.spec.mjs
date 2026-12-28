import { test, expect } from '@playwright/test';

// Side windows in the prototype's look (plan 2026-12-20-redesign-phase-h-side-windows, H3–H5). Each window is its own
// page; the shell is stubbed, so these check the page: what it shows for each native state, what it sends back, the
// prototype's look and the button limit (AGENTS.md).

const counted = page => page.locator('button:visible').evaluateAll(nodes => nodes.filter(node => !node.matches('.pox, .link, [role=menuitem], [role=tab], .row-act')).length);

async function meetingCard(page, card) {
  await page.addInitScript(initial => {
    window.__card = initial;
    window.__calls = [];
    window.__TAURI__ = { core: { invoke: async (command, args) => {
      if (command === 'meeting_result_get') return window.__card;
      if (command === 'meeting_result_action') { window.__calls.push(args); return null; }
      throw new Error(`Unexpected command: ${command}`);
    } } };
  }, card);
  await page.setViewportSize({ width: 380, height: 240 });
  await page.goto('/assets/meeting-result.html');
}

// Linux container gap, not yet diagnosed; the macOS CI job runs this test.
test('the meeting card shows each step of 1.0.190 in the prototype card and sends its presses back', { tag: '@linux-gap' }, async ({ page }) => {
  await meetingCard(page, { id: 'm1', step: 'finishing', title: 'Team sync', minutes: 24 });
  const card = page.locator('.pomeetcard');
  await expect(card).toBeVisible();
  await expect(page.locator('#meeting-result-title')).toHaveText('Team sync');
  await expect(page.locator('#meeting-result-meta')).toHaveText('Recording stopped · 24 min');
  await expect(page.locator('.pmsteps li')).toHaveText(['Recording saved', 'Finishing the transcript', 'Writing the notes']);
  await expect(page.locator('.pmsteps li[data-state=done] svg.i')).toHaveCount(1);
  await expect(page.locator('.pmsteps li[data-state=now] .pospin')).toHaveCount(1);
  await expect(page.locator('.pmsteps li[data-state=todo] .pmtodo')).toHaveCount(1);
  await expect(page.locator('#meeting-result-note')).toHaveText('You can close this; OfficeKit keeps going and saves the notes.');
  expect(await counted(page)).toBe(0);

  await page.evaluate(() => { window.__card = { id: 'm1', step: 'saved', title: 'Team sync', minutes: 24, actionItems: 2, coachingTips: 3, summary: 'The Q4 board pack is final.' }; });
  await expect(page.locator('#meeting-result-title')).toHaveText('Team sync notes saved');
  await expect(page.locator('#meeting-result-meta')).toHaveText('24 min · 2 action items · Saved meetings · 3 coaching tips');
  await expect(page.locator('#meeting-result-summary')).toHaveText('Summary: The Q4 board pack is final.');
  await expect(page.locator('#meeting-result-icon svg.i')).toHaveCount(1);
  await expect(page.getByRole('button', { name: 'Open notes' })).toHaveClass(/\bprimary\b/);
  expect(await counted(page)).toBe(2);
  await page.getByRole('button', { name: 'Copy notes' }).click();
  await expect(page.getByRole('button', { name: 'Copied' })).toBeVisible();
  await page.locator('#meeting-result-coaching').click();
  await page.getByRole('button', { name: 'Open notes' }).click();
  await page.locator('#meeting-result-dismiss').click();
  await page.keyboard.press('Escape');
  await expect.poll(() => page.evaluate(() => window.__calls.map(call => call.action))).toEqual(['copy', 'open-coaching', 'open-notes', 'close', 'close']);
  expect(await page.evaluate(() => window.__calls.every(call => call.id === 'm1'))).toBe(true);
});

test('the meeting card reports no speech and failed notes, and fits its 380 x 240 window', async ({ page }) => {
  await meetingCard(page, { id: 'm2', step: 'failed', title: 'Standup', minutes: 3, note: 'could not finish' });
  await expect(page.locator('#meeting-result-title')).toHaveText("The notes weren't made");
  await expect(page.locator('.pmsteps li[data-state=failed]')).toContainText(['Writing the notes', 'could not finish'].join(''));
  await expect(page.locator('.pmsteps li[data-state=failed] svg.i')).toHaveCount(1);
  await expect(page.getByRole('button', { name: 'Open transcript' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Try again' })).toBeVisible();
  expect(await counted(page)).toBe(2);
  const box = await page.locator('.pomeetcard').boundingBox();
  expect(box.x).toBeGreaterThanOrEqual(0);
  expect(box.y + box.height).toBeLessThanOrEqual(240);
  expect(box.x + box.width).toBeLessThanOrEqual(380);
  const scrolls = await page.locator('.pmb').evaluate(node => node.scrollHeight - node.clientHeight);
  expect(scrolls).toBeLessThanOrEqual(0);

  await page.evaluate(() => { window.__card = { id: 'm2', step: 'empty', title: 'Standup', minutes: 3 }; });
  await expect(page.locator('#meeting-result-title')).toHaveText('No speech was heard');
  await expect(page.locator('#meeting-result-icon')).toHaveAttribute('data-icon', 'bad');
  await expect(page.getByRole('button', { name: 'Open Meeting recorder' })).toBeVisible();
  expect(await counted(page)).toBe(1);
  const look = await page.evaluate(() => ({ font: getComputedStyle(document.body).fontFamily, radius: getComputedStyle(document.querySelector('.pomeetcard')).borderTopLeftRadius }));
  expect(look.font).toMatch(/^-apple-system/);
  expect(look.radius).toBe('18px');
});

async function reminder(page, prompt, calendar = null) {
  await page.addInitScript(({ prompt, calendar }) => {
    window.__calls = [];
    const settings = { corner: 'bottom-right', reducedMotion: false, water: { snoozeMinutes: 5 }, breaks: { snoozeMinutes: 10 }, eyes: { snoozeMinutes: 5, durationSeconds: 20 } };
    window.__TAURI__ = { core: { invoke: async (command, args) => {
      if (command === 'ergonomics_get_state') return { settings, prompt, calendar };
      if (command === 'ergonomics_companion_hit_areas') return null;
      if (command === 'ergonomics_reminder_action') { window.__calls.push(args); return null; }
      throw new Error(`Unexpected command: ${command}`);
    } } };
  }, { prompt, calendar });
  await page.setViewportSize({ width: 380, height: 240 });
  await page.goto('/assets/ergonomics-companion.html');
}

test('the reminder wears the prototype card with 1.0.190 mascot in its picture tile, inside its 380 x 240 window', async ({ page }) => {
  await reminder(page, { id: 'w1', kind: 'water', phase: 'ready', remainingSeconds: null, preview: false });
  const card = page.locator('.pocompcard');
  await expect(card).toBeVisible();
  await expect(page.locator('#companion-title')).toHaveText('Time for a sip?');
  await expect(page.locator('.pcpic #companion-character')).toBeVisible();
  await expect(page.locator('#companion-snooze')).toHaveText('Snooze · 5 min');
  expect(await page.locator('body button:not(.ergonomics-link):not(.ergonomics-row-action):not(.pox):visible').count()).toBe(2);
  expect(await page.locator('body button:visible').count()).toBeLessThanOrEqual(4);
  const look = await page.evaluate(() => {
    const css = node => getComputedStyle(document.querySelector(node));
    return { font: css('body').fontFamily, radius: css('.pocompcard').borderTopLeftRadius, tile: css('.pcpic').borderTopLeftRadius, close: css('#companion-close').opacity, icon: document.querySelector('#companion-close svg.i') !== null };
  });
  expect(look.font).toMatch(/^-apple-system/);
  expect(look.radius).toBe('18px');
  expect(look.tile).toBe('14px');
  expect(look.close).toBe('1');
  expect(look.icon).toBe(true);
  for (const id of ['#companion-primary', '#companion-snooze', '#companion-more', '#companion-close']) {
    const box = await page.locator(id).boundingBox();
    expect(box.x).toBeGreaterThanOrEqual(0);
    expect(box.y).toBeGreaterThanOrEqual(0);
    expect(box.x + box.width).toBeLessThanOrEqual(380);
    expect(box.y + box.height).toBeLessThanOrEqual(240);
  }
  // Close sits on the card's top-right corner, as the prototype's ✕ does.
  const [cardBox, closeBox] = [await card.boundingBox(), await page.locator('#companion-close').boundingBox()];
  expect(Math.round(cardBox.x + cardBox.width - (closeBox.x + closeBox.width))).toBe(8);
  expect(Math.round(closeBox.y - cardBox.y)).toBe(8);
  await page.locator('#companion-more').click();
  await expect(page.getByRole('menuitem', { name: 'Pause all · 1 hour' })).toBeVisible();
  await page.getByRole('menuitem', { name: 'Pause all · 1 hour' }).click();
  await expect.poll(() => page.evaluate(() => window.__calls.at(-1))).toEqual({ reminderId: '', action: 'pause' });
});

test('a meeting reminder keeps the large countdown at the title right and the long title inside the card', async ({ page }) => {
  const start = Math.floor(Date.now() / 1000) + 1200;
  await reminder(page, { id: 'm1', kind: 'meeting', phase: 'ready', remainingSeconds: 1200, preview: false, recordOffer: false },
    { status: 'allowed', calendars: [], selectedEvent: { id: 'm1', title: 'Quarterly planning review with the whole design and engineering group', calendarTitle: 'Work', start }, preview: false });
  await expect(page.locator('#companion-countdown')).toHaveText('20:00');
  await expect(page.locator('.pcclock')).toHaveClass(/is-meeting/);
  const box = await page.evaluate(() => {
    const r = id => document.getElementById(id).getBoundingClientRect();
    return { title: r('companion-title'), clock: r('companion-clock'), card: document.querySelector('.pocompcard').getBoundingClientRect() };
  });
  expect(box.clock.left).toBeGreaterThan(box.title.right - 1);
  expect(box.title.height).toBeLessThanOrEqual(41);
  expect(box.card.bottom).toBeLessThanOrEqual(240);
  expect(await page.locator('body button:not(.ergonomics-link):not(.ergonomics-row-action):not(.pox):visible').count()).toBe(1);
});

test('the Live Workspace wears the prototype window in both appearances with its two counted buttons', async ({ page }) => {
  await page.addInitScript(() => {
    window.__TAURI__ = { core: { invoke: async command => command === 'coach_workspace_snapshot' ? { open: true, state: 'listening', checksAvailable: true, wordCount: 0, parts: [], fixes: [], paceWpm: null } : null } };
  });
  await page.setViewportSize({ width: 420, height: 620 });
  const looks = [];
  for (const scheme of ['light', 'dark']) {
    await page.emulateMedia({ colorScheme: scheme });
    await page.goto('/assets/coach-workspace.html');
    await expect(page.locator('#ws-title')).toHaveText('Live Workspace');
    looks.push(await page.evaluate(() => {
      const css = selector => getComputedStyle(document.querySelector(selector));
      return { font: css('body').fontFamily, radius: css('.ws').borderTopLeftRadius, card: css('.ws').backgroundColor, header: css('.ws header').height,
        icons: document.querySelectorAll('header svg.i').length, moreInHeader: !!document.querySelector('header #ws-more') };
    }));
  }
  for (const look of looks) {
    expect(look.font).toMatch(/^-apple-system/);
    expect(look.radius).toBe('14px');
    expect(look.header).toBe('40px');
    expect(look.icons).toBe(2);
    expect(look.moreInHeader).toBe(true);
  }
  expect(looks[0].card).not.toBe(looks[1].card);
  expect(await page.locator('button:visible:not(.row-act):not([role=tab]):not([role=menuitem])').count()).toBe(2);
});
