import { expect, test } from '@playwright/test';
import { buttonCount, openApp, rec, serveCatalogue } from './catalogue-real.mjs';

// Ergonomics on a stubbed shell (plan 2026-12-20-redesign-phase-d6-audio-remaining, D6-1): the one page for the five
// reminder entries opens on the native state (never the prototype's sample), autosaves through
// ergonomics_update_settings with 1.0.190's schema check, pauses and resumes as 1.0.190 did, and a locked Mac reads nothing.
const TOOLS = [rec('ergonomics_break', 'Break & Stretch Reminders', 'Ergonomics', { search_only: true }), rec('ergonomics_water', 'Water Reminders', 'Ergonomics', { search_only: true }),
  rec('meeting_countdown', 'Meeting Countdown', 'Ergonomics', { search_only: true }), rec('loan_emi', 'Loan EMI', 'Calculators')];
const settings = (over = {}) => ({ version: 1, corner: 'top-left', reducedMotion: false, quietHours: { enabled: true, startMinutes: 1320, endMinutes: 480 },
  breaks: { enabled: true, intervalMinutes: 45, durationSeconds: 120, snoozeMinutes: 5 }, eyes: { enabled: false, intervalMinutes: 25, durationSeconds: 20, snoozeMinutes: 5 },
  water: { enabled: false, intervalMinutes: 60, durationSeconds: 0, snoozeMinutes: 5 }, posture: { enabled: false, dwellSeconds: 20, cooldownMinutes: 5, snoozeMinutes: 5 },
  meetings: { enabled: false, allCalendars: true, calendarIds: [], offerRecording: false }, ...over });
const snapshot = (s, over = {}) => ({ settings: s, nextDue: [{ kind: 'break', seconds: 1500 }], pausedRemainingSeconds: null, away: false, naturalBreak: false,
  motion: { status: 'disabled' }, calendar: { status: 'disabled' }, activitySupported: true, ...over });

async function start(page, { lic = 'active', state = snapshot(settings()), calendar = null } = {}) {
  await page.addInitScript(([lic, state, calendar]) => {
    Object.assign(window, { __lic: lic, __calls: [], __state: state, __listeners: {}, __fail: {} });
    const invoke = async (cmd, args) => {
      window.__calls.push({ command: cmd, args: args === undefined ? null : JSON.parse(JSON.stringify(args)) });
      if (cmd === 'license_state') return window.__lic;
      if (cmd === 'license_status') return { device_slots_used: 1, device_slots_allowed: 3 };
      if (cmd === 'file_intake_pending') return [];
      if (window.__lic !== 'active' && !['officekit_quit', 'app_version'].includes(cmd)) throw 'license_required';
      if (window.__fail[cmd]) throw window.__fail[cmd];
      if (cmd === 'ergonomics_get_state') return window.__state;
      if (cmd === 'ergonomics_update_settings') { window.__state = { ...window.__state, settings: args.settings, calendar: calendar && args.settings.meetings.enabled && window.__state.calendar.status === 'disabled' ? calendar : window.__state.calendar }; return window.__state; }
      if (cmd === 'ergonomics_motion_action') { window.__state = { ...window.__state, settings: { ...window.__state.settings, posture: { ...window.__state.settings.posture, enabled: args.action === 'enable' } }, motion: { status: args.action === 'enable' ? 'calibrating' : 'disabled' } }; return window.__state; }
      if (cmd.startsWith('ergonomics_')) return window.__state;
      return null;
    };
    window.__TAURI__ = { core: { invoke }, event: { listen: async (n, fn) => { window.__listeners[n] = fn; return () => {}; }, emit: async () => {} } };
  }, [lic, state, calendar]);
  await serveCatalogue(page, { tools: TOOLS });
  return openApp(page);
}
async function open(page, name) {
  await page.keyboard.press('Meta+k');
  await expect(page.locator('#pal')).toHaveClass(/on/);
  await page.locator('#pin').fill(name);
  await page.locator('#pal .res').filter({ has: page.locator('b', { hasText: new RegExp(`^${name}$`) }) }).first().click();
  await expect(page.locator('#v-tool .pg-enow')).toBeVisible();
}
const calls = (page, cmd) => page.evaluate(c => window.__calls.filter(x => x.command === c).map(x => x.args), cmd);
const v = page => page.locator('#v-tool');

test('opens on this Mac\'s reminder settings, never the sample, with the entry\'s row picked out', async ({ page }) => {
  const problems = await start(page);
  await open(page, 'Water reminders');
  await expect(v(page).locator('.pg-entext')).toHaveText('On · Move & stretch in 25 min · active time only');
  await expect(v(page).locator('[data-ers="break"]')).toHaveAttribute('aria-checked', 'true');
  await expect(v(page).locator('[data-ers="eyes"]')).toHaveAttribute('aria-checked', 'false'); // the sample had it on
  await expect(v(page).locator('[data-erv="brk"]')).toHaveValue('45');
  await expect(v(page).locator('[data-erv="eyes"] option:checked')).toHaveText('Custom: 25 min'); // a stored value off the list
  await expect(v(page).locator('[data-ercorner="top-left"]')).toHaveAttribute('aria-checked', 'true');
  await expect(v(page).locator('#pg-er-water')).toHaveClass(/hi/);
  await expect(v(page)).not.toContainText('Prototype:');
  expect(await buttonCount(page)).toBeLessThanOrEqual(3);
  expect(await calls(page, 'ergonomics_get_state')).toHaveLength(1);
  expect(problems).toEqual([]);
});

for (const [how, state] of [['no answer', null], ['an answer that is not one', { settings: {} }]]) {
  test(`reminders that cannot be read say so, never "Checking": ${how}`, async ({ page }) => {
    await start(page, { state });
    await open(page, 'Break reminders');
    await expect(v(page).locator('.pg-entext')).toHaveText('Your reminders could not be read.');
    await expect(v(page)).not.toContainText('Checking');
    expect((await calls(page, 'ergonomics_get_state')).length).toBeLessThan(3); // drawing the page does not ask again and again
  });
}

test('every change saves at once through the native schema; an invalid one is refused and nothing is sent', async ({ page }) => {
  await start(page);
  await open(page, 'Break reminders');
  await v(page).locator('[data-erv="brk"]').selectOption('60');
  await expect(v(page).locator('.pg-saved')).toHaveText('Saved.');
  let saved = await calls(page, 'ergonomics_update_settings');
  expect(saved.at(-1).settings.breaks).toEqual({ enabled: true, intervalMinutes: 60, durationSeconds: 120, snoozeMinutes: 5 });
  expect(saved.at(-1).settings.corner).toBe('top-left');
  await v(page).locator('[data-ers="eyes"]').click();
  await expect(v(page).locator('[data-ers="eyes"]')).toHaveAttribute('aria-checked', 'true');
  saved = await calls(page, 'ergonomics_update_settings');
  expect(saved.at(-1).settings.eyes.enabled).toBe(true);
  expect(saved.at(-1).settings.breaks.intervalMinutes).toBe(60);
  const n = saved.length;
  await v(page).locator('[data-erq="startMinutes"]').selectOption('480');
  await expect(v(page).locator('.pg-saved')).toHaveText('Quiet hours need different start and end times.');
  await expect(v(page).locator('[data-erq="startMinutes"]')).toHaveValue('1320');
  expect(await calls(page, 'ergonomics_update_settings')).toHaveLength(n);
  await page.evaluate(() => { window.__fail.ergonomics_update_settings = 'disk full'; });
  await v(page).locator('[data-ers="reduce"]').click();
  await expect(v(page).locator('.pg-saved')).toContainText('Could not save that change.');
  await expect(v(page).locator('[data-ers="reduce"]')).toHaveAttribute('aria-checked', 'false');
});

test('Pause for an hour, until tomorrow, and Resume use 1.0.190\'s commands; Try one now shows a sample', async ({ page }) => {
  await start(page);
  await open(page, 'Break reminders');
  await v(page).locator('[data-ere="pause"]').click();
  await v(page).locator('[data-erpause="hour"]').click();
  expect(await calls(page, 'ergonomics_reminder_action')).toEqual([{ reminderId: '', action: 'pause' }]);
  await v(page).locator('[data-ere="pause"]').click();
  await v(page).locator('[data-erpause="tomorrow"]').click();
  await expect(v(page).locator('.pg-entext')).toContainText('Paused until');
  expect((await calls(page, 'ergonomics_update_settings')).at(-1).settings.quickControlsPaused).toBe(true);
  expect(await page.evaluate(() => Number(localStorage.getItem('officekit.ergonomics.resumeAt')))).toBeGreaterThan(Date.now());
  await v(page).locator('[data-ere="resume"]').click();
  await expect(v(page).locator('.pg-entext')).toContainText('On ·');
  expect((await calls(page, 'ergonomics_update_settings')).at(-1).settings.quickControlsPaused).toBe(false);
  expect(await page.evaluate(() => localStorage.getItem('officekit.ergonomics.resumeAt'))).toBeNull();
  await v(page).locator('[data-ere="try"]').click();
  expect(await calls(page, 'ergonomics_preview')).toEqual([{ kind: 'break' }]);
  await expect(v(page).locator('.pg-saved')).toHaveText('Showing a sample reminder.');
});

test('head angle goes through the motion command; meeting countdowns ask for calendar access; a state event redraws', async ({ page }) => {
  await start(page, { calendar: { status: 'permission-needed' } });
  await open(page, 'Meeting countdown');
  await expect(v(page).locator('#pg-er-meeting')).toHaveClass(/hi/);
  await v(page).locator('[data-ers="posture"]').click();
  expect(await calls(page, 'ergonomics_motion_action')).toEqual([{ action: 'enable' }]);
  await expect(v(page).locator('#pg-er-posture')).toContainText('Sit comfortably while your baseline is measured.');
  await v(page).locator('[data-ers="meeting"]').click();
  await expect.poll(() => calls(page, 'ergonomics_calendar_action')).toEqual([{ action: 'permission' }]);
  await expect(v(page).locator('#pg-er-meeting')).toContainText('Calendar access is needed to see upcoming meetings.');
  await page.evaluate(() => { const s = window.__state.settings; window.__state = { ...window.__state, settings: { ...s, meetings: { ...s.meetings, allCalendars: false, calendarIds: ['w'] } },
    calendar: { status: 'allowed', calendars: [{ id: 'w', title: 'Work' }, { id: 'h', title: 'Home <b>' }], selectedEvent: null } };
    window.__listeners['ergonomics:state']({ payload: window.__state }); });
  await expect(v(page).locator('.pg-cals')).toContainText('1 of 2 selected');
  await expect(v(page).locator('.pg-cals')).toContainText('Home <b>');
  await v(page).locator('[data-ercal="h"]').click();
  await expect(v(page).locator('.pg-cals')).toContainText('2 of 2 selected');
  await expect.poll(async () => (await calls(page, 'ergonomics_update_settings')).at(-1).settings.meetings.calendarIds).toEqual(['w', 'h']);
});

test('a locked Mac reads nothing and every control asks to activate first', async ({ page }) => {
  await start(page, { lic: 'locked' });
  await open(page, 'Water reminders');
  await expect(v(page).locator('.freeline')).toContainText('is part of the full version');
  await expect(v(page).locator('.pg-entext')).toHaveText('Off');
  await v(page).locator('[data-ers="water"]').click();
  await expect(page.locator('#v-activate')).toBeVisible();
  await expect(page.locator('#a-email')).toBeFocused(); // the page focuses this itself; Escape still leaves while it is empty
  // Typed details are never thrown away by Escape; emptied again, it leaves.
  for (const field of ['#a-email', '#a-key']) {
    await page.locator(field).fill('typed');
    await page.keyboard.press('Escape');
    await expect(page.locator('#v-activate')).toBeVisible();
    await expect(page.locator(field)).toHaveValue('typed');
    await page.locator('#backbtn').focus(); // nor once focus has moved off the fields
    await page.keyboard.press('Escape');
    await expect(page.locator('#v-activate')).toBeVisible();
    await expect(page.locator(field)).toHaveValue('typed');
    await page.locator(field).fill('');
  }
  await page.keyboard.press('Escape');
  await v(page).locator('[data-ere="try"]').click();
  await expect(page.locator('#v-activate')).toBeVisible();
  expect(await page.evaluate(() => window.__calls.filter(c => c.command.startsWith('ergonomics_')).length)).toBe(0);
  expect(await buttonCount(page)).toBeLessThanOrEqual(3);
});
