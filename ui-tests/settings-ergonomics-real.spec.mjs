import { expect, test } from '@playwright/test';
import { buttonCount } from './catalogue-real.mjs';
import { calls, openSettings, pane, startSettings, status } from './settings-stub.mjs';

// Settings › Ergonomics on a stubbed shell (plan 2026-12-20-redesign-phase-f-settings, F-7): the same reminder state as the
// Ergonomics page (ergonomics_get_state and the ergonomics:state event), saved through ergonomics_update_settings with
// 1.0.190's schema check; the live line and Pause read the real state, never the prototype's sample.
const settings = { version: 1, corner: 'top-left', reducedMotion: false, quietHours: { enabled: true, startMinutes: 1320, endMinutes: 480 },
  breaks: { enabled: true, intervalMinutes: 45, durationSeconds: 120, snoozeMinutes: 5 }, eyes: { enabled: false, intervalMinutes: 25, durationSeconds: 20, snoozeMinutes: 5 },
  water: { enabled: false, intervalMinutes: 60, durationSeconds: 0, snoozeMinutes: 5 }, posture: { enabled: false, dwellSeconds: 20, cooldownMinutes: 5, snoozeMinutes: 5 },
  meetings: { enabled: false, allCalendars: true, calendarIds: [], offerRecording: false } };
const state = { settings, nextDue: [{ kind: 'break', seconds: 1500 }], pausedRemainingSeconds: null, away: false, naturalBreak: false,
  motion: { status: 'disabled' }, calendar: { status: 'disabled' }, activitySupported: true };
const NATIVE = {
  ergonomics_get_state: 'fn:(a,w)=>w.__erg',
  ergonomics_update_settings: 'fn:(a,w)=>{ w.__erg = { ...w.__erg, settings: a.settings }; return w.__erg; }',
  ergonomics_reminder_action: 'fn:(a,w)=>{ w.__erg = { ...w.__erg, pausedRemainingSeconds: a.action === "pause" ? 3600 : null }; return w.__erg; }',
  ergonomics_preview: 'fn:(a,w)=>w.__erg',
};
async function start(page, opts = {}) {
  const problems = await startSettings(page, { native: NATIVE, ...opts });
  await page.evaluate(s => { window.__erg = s; }, state);
  return problems;
}

test('Ergonomics shows the live reminder line and this Mac\'s reminders, and saves each change', async ({ page }) => {
  const problems = await start(page);
  await openSettings(page, 'ergonomics');
  const p = pane(page);
  await expect(p.locator('.pnow')).toContainText('On · Move & stretch in 25 min');
  await expect(p.locator('[data-sk="erg.sw.break"]')).toHaveAttribute('aria-checked', 'true');
  await expect(p.locator('[data-sk="erg.sw.eyes"]')).toHaveAttribute('aria-checked', 'false');
  await expect(p.locator('[aria-label="Eye rest interval"]')).toHaveValue('25');
  await expect(p.locator('[aria-label="Break interval"]')).toHaveValue('45');
  await expect(p.locator('[data-sk="erg.corner"][aria-checked="true"]')).toHaveAttribute('data-v', 'top-left');
  await expect(p).not.toContainText('Off · switch on a reminder below');
  expect(await buttonCount(page)).toBeLessThanOrEqual(3);

  await p.locator('[data-sk="erg.sw.eyes"] .sw').click(); // the row's middle is its duration menu in a small window
  await expect(p.locator('[data-sk="erg.sw.eyes"]')).toHaveAttribute('aria-checked', 'true');
  expect((await calls(page, 'ergonomics_update_settings')).at(-1).settings.eyes.enabled).toBe(true);
  await p.locator('[aria-label="Water interval"]').selectOption('90');
  await expect.poll(async () => (await calls(page, 'ergonomics_update_settings')).at(-1).settings.water.intervalMinutes).toBe(90);
  await p.locator('[data-sk="erg.corner"][data-v="bottom-right"]').click();
  await expect.poll(async () => (await calls(page, 'ergonomics_update_settings')).at(-1).settings.corner).toBe('bottom-right');
  // 1.0.190's schema check: equal quiet-hour times are refused before anything is sent.
  const sent = (await calls(page, 'ergonomics_update_settings')).length;
  await p.locator('[aria-label="Quiet hours start"]').selectOption('480');
  await expect(status(page)).toHaveText('Quiet hours need different start and end times.');
  expect((await calls(page, 'ergonomics_update_settings')).length).toBe(sent);
  // Pause for an hour, then the native state event brings the paused line.
  await p.locator('[data-sk="erg.pause"]').selectOption('hour');
  await expect.poll(async () => (await calls(page, 'ergonomics_reminder_action')).at(-1)).toEqual({ reminderId: '', action: 'pause' });
  await expect(p.locator('[data-sk="erg.resume"]')).toBeVisible();
  expect(problems).toEqual([]);
});

test('a locked Mac reads no reminders and every control asks to activate', async ({ page }) => {
  await start(page, { lic: 'locked' });
  await openSettings(page, 'ergonomics');
  const p = pane(page);
  await expect(p).toContainText('Reminders are read once OfficeKit is activated.');
  await expect(p.locator('[data-sk^="erg.sw"]')).toHaveCount(0);
  expect(await page.evaluate(() => window.__calls.map(c => c.command).filter(c => c.startsWith('ergonomics_')))).toEqual([]);
});
