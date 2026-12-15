import { test, expect } from '@playwright/test';
import fs from 'node:fs';

// Applications, Startup items and Security check (approved mock storage-cleaner-parity, frames 5–7; decisions in DESIGN_SYSTEM.md).
// Native commands and the three tools' routes are stubbed; everything else is the real API. Each screen's counted
// buttons match the mock: Applications 1, Startup items 0, Security check 0.
const API = `http://127.0.0.1:${process.env.OFFICEKIT_UI_TEST_API_PORT || '19873'}`;
const SHOTS = process.env.OFFICEKIT_SYSTEM_TOOLS_SHOTS || '';
const GB = 1e9, MB = 1e6, now = Date.now() / 1000, day = 86400;
const hex = (seed, length = 24) => seed.repeat(length).slice(0, length);
const leftover = (seed, kind, sizeBytes) => ({ id: hex(seed), path: `/Users/demo/Library/${kind}/com.example.${seed}`, kind, sizeBytes });
function app(seed, name, appBytes, extra = {}) {
  const leftovers = extra.leftovers ?? [], reason = extra.reason ?? '';
  const leftoverBytes = leftovers.reduce((sum, item) => sum + item.sizeBytes, 0);
  return { id: hex(seed), name, bundleId: extra.bundleId ?? `com.example.${seed}`, version: '1.0', path: `/Applications/${name}.app`, sizeBytes: appBytes + leftoverBytes, appBytes, leftoverBytes,
    lastUsedAt: extra.lastUsedAt ?? now - 200 * day, source: extra.source ?? 'other', apple: extra.apple ?? false, running: false, removable: reason === '', reason, uninstaller: extra.uninstaller ?? false, leftovers };
}
const apps = [
  app('a', 'Xcode', 11.2 * GB, { source: 'app-store', lastUsedAt: now - 210 * day, leftovers: [leftover('b', 'Application Support', 0.7 * GB), leftover('c', 'Caches', 0.5 * GB)] }),
  app('d', 'Adobe Photoshop 2025', 5.1 * GB, { uninstaller: true, reason: 'Use its own uninstaller', lastUsedAt: now - 3 * day }),
  app('e', 'zoom.us', 400 * MB, { lastUsedAt: now - 400 * day, leftovers: [leftover('f', 'Caches', 10 * MB)] }),
  app('1', 'Safari', 0, { apple: true, reason: 'Part of macOS', bundleId: 'com.apple.Safari' }),
];
const orphans = [{ id: hex('2'), bundleId: 'com.bohemiancoding.sketch3', sizeBytes: 3 * GB, items: [leftover('3', 'Application Support', 3 * GB)] },
  { id: hex('4'), bundleId: 'com.docker.docker', sizeBytes: 400 * MB, items: [leftover('5', 'Containers', 400 * MB)] }];
const report = { apps, orphans, totalBytes: apps.reduce((sum, item) => sum + item.sizeBytes, 0), orphanBytes: orphans.reduce((sum, item) => sum + item.sizeBytes, 0), spotlight: true };
const scan = { id: '3f2b6c1e-1111-4222-8333-944455556666', state: 'ready', report, error: null, startedAt: now - 5, checkedAt: now };
const startupItem = (seed, name, extra = {}) => ({ id: hex(seed, 32), label: extra.label ?? `com.example.${name.toLowerCase().replace(/\W/g, '')}`, name, publisher: 'Example Inc.', scope: 'user', enabled: true, loaded: true, broken: false, switchable: true, program: '/Applications/Example.app/Contents/MacOS/helper', ...extra });
const startup = { checkedAt: now, items: [
  startupItem('a', 'Google Updater', { label: 'com.google.GoogleUpdater.wake', publisher: 'Google LLC' }),
  startupItem('b', 'Zoom updater', { label: 'us.zoom.updater.login.check', publisher: 'Zoom Video Communications' }),
  startupItem('c', 'com.example.helper', { broken: true, publisher: null, program: null }),
  startupItem('d', 'Adobe Creative Cloud', { scope: 'all', label: 'com.adobe.ccxprocess', publisher: 'Adobe Inc.' }),
  startupItem('e', 'Microsoft AutoUpdate', { scope: 'all', enabled: false, label: 'com.microsoft.update.agent', publisher: null }),
] };
const securityItems = [
  { id: 'firewall', state: 'off', detail: 'Incoming connections aren’t filtered.', version: null },
  { id: 'filevault', state: 'on', detail: 'The startup disk is encrypted.', version: null },
  { id: 'gatekeeper', state: 'on', detail: 'Only apps from trusted developers open without a warning.', version: null },
  { id: 'sip', state: 'on', detail: 'Protected system files can’t be changed.', version: null },
  { id: 'xprotect', state: 'current', detail: 'Malware definitions 5293, updated 3 days ago.', version: '5293' },
  { id: 'auto-security-updates', state: 'on', detail: 'Security responses and system files install automatically.', version: null },
];
const security = { checkedAt: now, items: securityItems, onCount: 5, attentionCount: 1 };

async function setup(page, { refuseSwitch = false } = {}) {
  const state = { planBodies: [], securityReads: 0 };
  await page.context().route('**/api/**', async route => {
    const request = route.request(), url = new URL(request.url());
    if (url.pathname === `/api/application-scans/${scan.id}`) return route.fulfill({ json: scan });
    if (url.pathname === '/api/application-removal-plans') {
      const body = request.postDataJSON();
      expect(Object.keys(body).sort()).toEqual(['appIds', 'orphanIds', 'scanId']);
      state.planBodies.push(body);
      const chosen = apps.filter(item => body.appIds.includes(item.id));
      return route.fulfill({ status: 201, json: { id: 'plan-1', expiresAt: Date.now() / 1000 + 300, apps: chosen.map(item => ({ id: item.id, name: item.name, sizeBytes: item.sizeBytes })), orphanIds: body.orphanIds, estimatedBytes: chosen.reduce((sum, item) => sum + item.sizeBytes, 0) } });
    }
    if (url.pathname === '/api/startup-items') return route.fulfill({ json: startup });
    if (url.pathname === '/api/security-status') { state.securityReads += 1; return route.fulfill({ json: security }); }
    const response = await route.fetch({ url: `${API}${url.pathname}${url.search}`, headers: { ...request.headers(), authorization: `Bearer ${process.env.OFFICEKIT_UI_TEST_TOKEN}`, origin: 'tauri://localhost' } });
    return route.fulfill({ response });
  });
  await page.goto('/');
  await page.evaluate(({ scan, apps, refuseSwitch, startup }) => {
    window.systemCalls = [];
    const replies = {
      application_scan_start: () => ({ ...scan, state: 'running', report: null, checkedAt: null }),
      application_removal_apply: ({ planId }) => {
        const chosen = apps.filter(item => window.systemPlanApps?.includes(item.id));
        const items = chosen.flatMap(item => [{ id: item.id, path: item.path, status: 'moved', sizeBytes: item.appBytes, message: 'Moved to Trash.' },
          ...item.leftovers.map(entry => ({ id: entry.id, path: entry.path, status: 'moved', sizeBytes: entry.sizeBytes, message: 'Moved to Trash.' }))]);
        return { id: planId, items, movedBytes: items.reduce((sum, item) => sum + item.sizeBytes, 0) };
      },
      application_reveal: () => null, application_uninstaller_open: () => null, security_settings_open: () => null,
      startup_item_set: ({ itemId, enabled }) => {
        if (refuseSwitch) throw 'macOS did not allow this change.';
        return { ...startup.items.find(item => item.id === itemId), enabled };
      },
    };
    window.__TAURI__ = { core: { invoke: async (command, args) => {
      if (!replies[command]) return null;
      window.systemCalls.push({ command, args: args ?? null });
      return replies[command](args);
    } } };
  }, { scan, apps, refuseSwitch, startup });
  return state;
}
async function openTool(page, action) {
  await page.evaluate(action => { switchTab('workspace'); officekitOpenDirectFileTool(action); }, action);
}
// AGENTS.md "Button Limit": counted buttons are .btn buttons; links, row actions, segments and tabs are not counted.
async function countedButtons(page) {
  const names = await page.locator('#tab-workspace button.btn:visible').evaluateAll(buttons => buttons
    .filter(button => !button.matches('.link,.ok-text-link,.ok-segment,[role="tab"],[aria-pressed]') && !button.closest('dialog:not([open])'))
    .map(button => button.textContent.replace(/\s+/g, ' ').trim()));
  expect(names.length, names.join(', ')).toBeLessThanOrEqual(3);
  return names;
}
async function shot(page, name) {
  if (!SHOTS) return;
  fs.mkdirSync(SHOTS, { recursive: true });
  await page.screenshot({ path: `${SHOTS}/${name}.png`, fullPage: true });
}

test('Applications checks on open and lists apps with size, last use and leftovers; one counted button', async ({ page }) => {
  await setup(page);
  await openTool(page, 'applications');
  await expect(page.locator('#direct-file-title')).toHaveText('Applications');
  await expect(page.locator('#applications-system-meta')).toContainText('4 apps ·');
  await expect(page.locator('#applications-system-meta')).toContainText('leftovers from removed apps: 3.4 GB');
  await expect(page.locator('#apps-sort-size')).toHaveAttribute('aria-pressed', 'true');
  await expect(page.locator(`#apps-row-${hex('a')}`)).toContainText('App Store');
  await expect(page.locator(`#apps-row-${hex('1')}`)).toContainText('Part of macOS · can’t be removed');
  await expect(page.locator(`#apps-select-${hex('1')}`)).toBeDisabled();
  await expect(page.locator(`#apps-select-${hex('d')}`)).toBeDisabled();
  await expect(page.locator(`#apps-row-${hex('d')}`)).toContainText('Use its uninstaller');
  await expect(page.locator(`#apps-uninstaller-${hex('d')}`)).toHaveText('Open uninstaller');
  await expect(page.locator('#apps-row-orphans')).toContainText('Sketch, Docker · app no longer installed');
  await expect(page.locator('#apps-primary')).toBeDisabled();
  expect(await countedButtons(page)).toEqual(['Move to Trash']);
  await page.locator('#apps-sort-name').click();
  await expect(page.locator('#apps-rows > .ok-storage-row').first()).toContainText('Adobe Photoshop 2025');
  await page.locator(`#apps-uninstaller-${hex('d')}`).click();
  await expect.poll(() => page.evaluate(() => window.systemCalls.find(call => call.command === 'application_uninstaller_open')?.args)).toEqual({ scanId: scan.id, appId: hex('d') });
  await shot(page, 'applications');
});

test('ticking two apps names them in the confirmation and moves them with opaque ids only', async ({ page }) => {
  const state = await setup(page);
  await openTool(page, 'applications');
  await page.locator(`#apps-select-${hex('a')}`).check();
  await page.locator(`#apps-select-${hex('e')}`).check();
  await expect(page.locator('#apps-primary')).toHaveText('Move 2 apps to Trash');
  await expect(page.locator('#applications-system-status')).toHaveText('2 apps selected · 12.8 GB');
  await page.locator(`#apps-review-${hex('a')}`).click();
  await expect(page.locator(`#apps-review-${hex('a')}`)).toHaveText('Hide');
  await expect(page.locator('#apps-rows')).toContainText('Application Support, Caches · 2 items');
  await page.locator('#apps-rows').getByRole('button', { name: 'Show in Finder' }).first().click();
  await expect.poll(() => page.evaluate(() => window.systemCalls.find(call => call.command === 'application_reveal')?.args)).toEqual({ scanId: scan.id, itemId: hex('b') });
  expect(await countedButtons(page)).toEqual(['Move 2 apps to Trash']);
  await page.evaluate(ids => { window.systemPlanApps = ids; }, [hex('a'), hex('e')]);
  await page.locator('#apps-primary').click();
  await expect(page.locator('#apps-confirm')).toBeVisible();
  await expect(page.locator('#apps-confirm-title')).toHaveText('Move Xcode and zoom.us to the Trash?');
  await expect(page.locator('#apps-confirm-text')).toHaveText('Their settings go too. You can put them back from Restore from Trash.');
  expect(await countedButtons(page)).toEqual(['Move 2 apps to Trash', 'Cancel', 'Move to Trash']);
  await page.locator('#apps-confirm-apply').click();
  await expect(page.locator('#apps-done')).toContainText('moved to Trash');
  expect(state.planBodies).toEqual([{ scanId: scan.id, appIds: [hex('a'), hex('e')], orphanIds: [] }]);
  await expect.poll(() => page.evaluate(() => window.systemCalls.find(call => call.command === 'application_removal_apply')?.args)).toEqual({ planId: 'plan-1' });
  await expect(page.locator('#apps-restore')).toHaveText('Put items back (Restore from Trash)');
  expect(await countedButtons(page)).toEqual([]);
  await shot(page, 'applications-done');
});

test('Startup items loads on open by scope and a switch applies at once; no counted buttons', async ({ page }) => {
  await setup(page);
  await openTool(page, 'startup_items');
  await expect(page.locator('#direct-file-title')).toHaveText('Startup items');
  await expect(page.locator('#startup-system-meta')).toHaveText('5 items · 4 on');
  await expect(page.locator('#startup-user .ok-storage-row')).toHaveCount(3);
  await expect(page.locator('#startup-all .ok-storage-row')).toHaveCount(2);
  await expect(page.locator(`#startup-row-${hex('a', 32)}`)).toContainText('com.google.GoogleUpdater.wake · Google LLC');
  await expect(page.locator(`#startup-row-${hex('c', 32)}`)).toContainText('Its program is missing');
  await expect(page.locator('#startup-system-status')).toHaveText('Switch changes apply at once.');
  expect(await countedButtons(page)).toEqual([]);
  // The only button is the in-text "Open Login Items in System Settings" link (UX-3), which the limit does not count.
  await expect(page.locator('#startup-system button')).toHaveCount(1);
  await expect(page.locator('#startup-system button')).toHaveId('startup-open-login-items');
  // The row is redrawn on change, so click (uncheck() would re-check the replaced element).
  await page.locator(`#startup-switch-${hex('a', 32)}`).click();
  await expect.poll(() => page.evaluate(() => window.systemCalls.find(call => call.command === 'startup_item_set')?.args)).toEqual({ itemId: hex('a', 32), enabled: false });
  await expect(page.locator('#startup-system-meta')).toHaveText('5 items · 3 on');
  await expect(page.locator('#startup-system-status')).toHaveText('Google Updater is off.');
  await shot(page, 'startup-items');
});

test('a refused startup switch goes back and says why', async ({ page }) => {
  await setup(page, { refuseSwitch: true });
  await openTool(page, 'startup_items');
  await page.locator(`#startup-switch-${hex('b', 32)}`).click();
  // The app's shared error styling also appends its Report bug action, so match on containment.
  await expect(page.locator('#startup-system-status')).toContainText('macOS did not allow this change.');
  await expect(page.locator(`#startup-switch-${hex('b', 32)}`)).toBeChecked();
  await expect(page.locator('#startup-system-meta')).toHaveText('5 items · 4 on');
});

test('Security check reads on open, shows 5 of 6 and opens the Firewall pane; no counted buttons', async ({ page }) => {
  const state = await setup(page);
  await openTool(page, 'security_check');
  await expect(page.locator('#direct-file-title')).toHaveText('Security check');
  await expect(page.locator('#security-summary')).toContainText('5 of 6');
  await expect(page.locator('#security-summary')).toContainText('protections are on. 1 needs attention.');
  await expect(page.locator('#security-row-firewall')).toContainText('Off');
  await expect(page.locator('#security-row-xprotect')).toContainText('Current');
  await expect(page.locator('#security-rows').getByRole('button', { name: 'Open Settings' })).toHaveCount(1);
  await expect(page.locator('#security-system-status')).toHaveText('Nothing was changed.');
  expect(await countedButtons(page)).toEqual([]);
  await page.locator('#security-settings-firewall').click();
  await expect.poll(() => page.evaluate(() => window.systemCalls.find(call => call.command === 'security_settings_open')?.args)).toEqual({ pane: 'firewall' });
  await page.locator('#security-check-again').click();
  await expect.poll(() => state.securityReads).toBe(2);
  await shot(page, 'security-check');
});

test('switching between the three pages and Storage shows one page at a time', async ({ page }) => {
  await setup(page);
  await openTool(page, 'startup_items');
  await expect(page.locator('#startup-system')).toBeVisible();
  await openTool(page, 'security_check');
  await expect(page.locator('#startup-system')).toBeHidden();
  await expect(page.locator('#security-system')).toBeVisible();
  await openTool(page, 'applications');
  await expect(page.locator('#security-system')).toBeHidden();
  await expect(page.locator('#applications-system')).toBeVisible();
  await openTool(page, 'trash_restore');
  await expect(page.locator('#applications-system')).toBeHidden();
});
