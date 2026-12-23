import { test, expect } from '@playwright/test';

test.beforeEach(async ({ page }) => {
  await page.route('**/api/**', route => {
    const url = new URL(route.request().url());
    return route.continue({
      url: `http://127.0.0.1:${process.env.OFFICEKIT_UI_TEST_API_PORT || '19873'}${url.pathname}${url.search}`,
      headers: {
        ...route.request().headers(),
        authorization: `Bearer ${process.env.OFFICEKIT_UI_TEST_TOKEN}`
      }
    });
  });
  await page.goto('/');
  await expect(page.locator('#tool-gallery-status')).not.toHaveText('Loading tools…');
});

// The tour starts from the ? menu (it no longer has a button in the bar).
async function startTour(page) {
  await page.locator('#officekit-help-button').click();
  await page.locator('#officekit-help-menu').getByRole('menuitem', { name: 'Take the tour' }).click();
}

test('Top bar: no microphone shortcut, no tour button, Activity beside Tools, the tour is in the ? menu', async ({ page }) => {
  const bar = page.locator('#officekit-topbar');
  await expect(bar.locator('button[data-officekit-click*="dictate"]')).toHaveCount(0);
  await expect(page.locator('#officekit-activity-trigger')).toHaveCount(0);
  await expect(page.locator('#officekit-tour-trigger')).toHaveCount(0);
  await expect(page.locator('[data-sidebar-tab="dictate"]')).toHaveCount(0);
  const activity = page.locator('[data-sidebar-tab="activity"]');
  await expect(activity).toBeVisible();
  await expect(activity).toHaveAccessibleName(/Activity/);
  await page.locator('#officekit-help-button').click();
  await expect(page.getByRole('menuitem', { name: 'Take the tour' })).toBeVisible();
});

test('Activity tab renders simplified clean empty state', async ({ page }) => {
  await page.locator('[data-sidebar-tab="activity"]').click();
  await expect(page.locator('#tab-activity')).toBeVisible();

  const activityContent = page.locator('#officekit-activity-content');
  await expect(activityContent).toBeVisible();
  
  // Clean unified empty state card
  await expect(activityContent.locator('.ok-activity-empty-card')).toBeVisible();
  await expect(activityContent).toContainText('No active operations');
  await expect(activityContent).toContainText('Background tasks and recent results will appear here as you work.');

  // Verify legacy double empty headings are gone
  await expect(activityContent).not.toContainText('Running · 0');
  await expect(activityContent).not.toContainText('Completed operations stay here while OfficeKit is open.');
});

test('App Tour end-to-end walkthrough covering Privacy, STT, System Rights, Window HUD, Storage, and Activity', async ({ page }) => {
  // Launch the tour from the ? menu
  await startTour(page);
  const modal = page.locator('#officekit-tour-modal');
  await expect(modal).toBeVisible();

  // Step 1: On-Device Privacy
  const spotlight = modal.locator('#officekit-tour-spotlight');
  await expect(spotlight).toBeVisible();
  await expect(modal.locator('#officekit-tour-badge')).toContainText('Step 1 of 7');
  await expect(modal.locator('#officekit-tour-title')).toContainText('Your files stay on this Mac');
  await expect(modal.locator('#officekit-tour-desc')).toContainText('Mac');

  // Step 2: Spotlight Search (⌘K)
  await modal.locator('#officekit-tour-next').click();
  await expect(modal.locator('#officekit-tour-badge')).toContainText('Step 2 of 7');
  await expect(modal.locator('#officekit-tour-title')).toContainText('Spotlight Quick Search');

  // Step 3: STT & System Rights (Microphone & Accessibility) via keyboard ArrowRight
  await page.keyboard.press('ArrowRight');
  await expect(modal.locator('#officekit-tour-badge')).toContainText('Step 3 of 7');
  await expect(modal.locator('#officekit-tour-title')).toContainText('Speech-to-Text & System Rights');
  await expect(modal.locator('#officekit-tour-desc')).toContainText('Accessibility');
  await expect(modal.locator('#officekit-tour-desc')).toContainText('Microphone');
  await expect(page.locator('#ok-toolbar-title')).toHaveClass(/ok-tour-highlight/);
  await expect(page.locator('#tab-dictate')).toBeVisible();

  // Step 4: Clipboard History & Snippets Studio
  await page.keyboard.press('ArrowRight');
  await expect(modal.locator('#officekit-tour-badge')).toContainText('Step 4 of 7');
  await expect(modal.locator('#officekit-tour-title')).toContainText('Clipboard History & Snippets Studio');
  await expect(modal.locator('#officekit-tour-desc')).toContainText('⌥V');
  await expect(page.locator('#tab-clipboard h1, #tab-clipboard h2').first()).toHaveClass(/ok-tour-highlight/);
  await expect(page.locator('#tab-clipboard')).toBeVisible();

  // Step 5: Window Arrangement & Floating HUD
  await page.keyboard.press('ArrowRight');
  await expect(modal.locator('#officekit-tour-badge')).toContainText('Step 5 of 7');
  await expect(modal.locator('#officekit-tour-title')).toContainText('Window Layouts & Menu Bar');
  // The step opens Settings › Windows & desktops and points at the window layout card.
  await expect(page.locator('#tab-settings')).toBeVisible();
  await expect(page.locator('#officekit-window-snap')).toBeVisible();

  // Step 6: Storage & Local Cleanup
  await page.keyboard.press('ArrowRight');
  await expect(modal.locator('#officekit-tour-badge')).toContainText('Step 6 of 7');
  await expect(modal.locator('#officekit-tour-title')).toContainText('Storage Analyzer & Local Cleanup');
  await expect(page.locator('#ok-toolbar-title')).toHaveClass(/ok-tour-highlight/);
  await expect(page.locator('#tab-workspace')).toBeVisible();

  // Step 7: Activity Monitor
  await page.keyboard.press('ArrowRight');
  await expect(modal.locator('#officekit-tour-badge')).toContainText('Step 7 of 7');
  await expect(modal.locator('#officekit-tour-title')).toContainText('Live Activity Monitor');
  await expect(page.locator('[data-sidebar-tab="activity"]')).toHaveClass(/ok-tour-highlight/);
  await expect(page.locator('#tab-activity')).toBeVisible();

  // Step backwards with ArrowLeft
  await page.keyboard.press('ArrowLeft');
  await expect(modal.locator('#officekit-tour-badge')).toContainText('Step 6 of 7');

  // Step forward to Step 7 and finish with "Get Started"
  await modal.locator('#officekit-tour-next').click();
  await expect(modal.locator('#officekit-tour-next')).toContainText('Get Started');
  
  // Toggle "Don't show on start" checkbox
  await modal.locator('#officekit-tour-dont-show').check();
  const seenPref = await page.evaluate(() => localStorage.getItem('officekit.tour.seen_v1'));
  expect(seenPref).toBe('true');

  // Finish tour
  await modal.locator('#officekit-tour-next').click();
  await expect(modal).toBeHidden();
  await expect(page.locator('.ok-tour-highlight')).toHaveCount(0);

  // Reopening tour and testing Escape key dismiss
  await startTour(page);
  await expect(modal).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(modal).toBeHidden();
  await expect(page.locator('.ok-tour-highlight')).toHaveCount(0);
});

test('every tour step keeps its card on top, its outline on the target and the app visible behind it', async ({ page }) => {
  await startTour(page);
  for (let step = 1; step <= 7; step += 1) {
    await expect(page.locator('#officekit-tour-badge')).toContainText(`Step ${step} of 7`);
    await expect.poll(() => page.evaluate((index) => {
      const card = document.getElementById('officekit-tour-card');
      const box = card.getBoundingClientRect();
      const target = OfficeKitTour.getSteps()[index].target();
      const mark = target.getBoundingClientRect();
      const outline = document.getElementById('officekit-tour-spotlight').getBoundingClientRect();
      let covered = 0;
      for (let x = 1; x < 6; x += 1) for (let y = 1; y < 6; y += 1) {
        if (!card.contains(document.elementFromPoint(box.left + box.width * x / 6, box.top + box.height * y / 6))) covered += 1;
      }
      const paper = getComputedStyle(card).backgroundColor;
      return {
        covered,
        targetShown: mark.width > 20 && mark.height > 10,
        // 6 px of space on every side; the outline never starts outside the window.
        outlineOnTarget: Math.abs(outline.left - Math.max(0, mark.left - 6)) <= 1 && Math.abs(outline.top - Math.max(0, mark.top - 6)) <= 1
          && Math.abs(outline.width - mark.width - 12) <= 1 && Math.abs(outline.height - mark.height - 12) <= 1,
        cardSolid: !/\/|rgba/.test(paper),
        layerClear: getComputedStyle(document.getElementById('officekit-tour-modal')).backgroundColor === 'rgba(0, 0, 0, 0)',
        buttons: [...card.querySelectorAll('button')].filter(button => button.getClientRects().length).length,
      };
    }, step - 1), `step ${step}`).toEqual({ covered: 0, targetShown: true, outlineOnTarget: true, cardSolid: true, layerClear: true, buttons: 3 });
    if (step < 7) await page.locator('#officekit-tour-next').click();
  }
});

test('Auto-start flow: triggers on fresh install, re-triggers on version update, respects user preference', async ({ page }) => {
  // 1. Fresh install auto-start check
  const freshInstallAutoStart = await page.evaluate(() => {
    localStorage.clear();
    return OfficeKitTour.shouldAutoStart({ allowInTests: true });
  });
  expect(freshInstallAutoStart).toBe(true);

  // Trigger auto-start on fresh install
  await page.evaluate(() => {
    OfficeKitTour.checkAutoStart({ force: true, immediate: true });
  });
  const modal = page.locator('#officekit-tour-modal');
  await expect(modal).toBeVisible();
  await expect(modal.locator('#officekit-tour-badge')).toContainText('Step 1 of 7');

  // Dismiss tour
  await modal.locator('#officekit-tour-close').click();
  await expect(modal).toBeHidden();

  // Seen flag and version are recorded on dismiss/completion
  const recordedSeen = await page.evaluate(() => localStorage.getItem('officekit.tour.seen_v1'));
  const recordedVersion = await page.evaluate(() => localStorage.getItem('officekit.tour.version'));
  expect(recordedSeen).toBe('true');
  const menuVersion = await page.locator('#app-build-version').textContent();
  expect(recordedVersion).toBe(menuVersion.replace('Version ', ''));

  // 2. Normal launch on the same version does NOT auto-start
  const sameVersionAutoStart = await page.evaluate(() => {
    return OfficeKitTour.shouldAutoStart({ allowInTests: true });
  });
  expect(sameVersionAutoStart).toBe(false);

  // 3. Version update auto-start check (e.g. upgraded from 0.9.0 to 1.0.0)
  const versionUpdateAutoStart = await page.evaluate(() => {
    localStorage.setItem('officekit.tour.seen_v1', 'true');
    localStorage.setItem('officekit.tour.version', '0.9.0');
    return OfficeKitTour.shouldAutoStart({ allowInTests: true });
  });
  expect(versionUpdateAutoStart).toBe(true);

  // 3b. A patch release (every merge to main) does not re-open the tour
  // Built from the running version, so raising the minor version does not break this test.
  const sameMinor = patch => `${recordedVersion.split('.').slice(0, 2).join('.')}.${patch}`;
  const patchUpdateAutoStart = await page.evaluate((earlierPatch) => {
    localStorage.setItem('officekit.tour.seen_v1', 'true');
    localStorage.setItem('officekit.tour.dont_show', 'false');
    localStorage.setItem('officekit.tour.version', earlierPatch);
    return OfficeKitTour.shouldAutoStart({ allowInTests: true });
  }, sameMinor(9999));
  expect(patchUpdateAutoStart).toBe(false);

  // 4. User preference: "Don't show on start" suppresses auto-start on current version
  const dontShowAutoStart = await page.evaluate((current) => {
    localStorage.setItem('officekit.tour.seen_v1', 'true');
    localStorage.setItem('officekit.tour.version', current);
    localStorage.setItem('officekit.tour.dont_show', 'true');
    return OfficeKitTour.shouldAutoStart({ allowInTests: true });
  }, recordedVersion);
  expect(dontShowAutoStart).toBe(false);

  // 5. Manual launch from the ? menu always opens tour regardless of preferences
  await startTour(page);
  await expect(modal).toBeVisible();
  await expect(modal.locator('#officekit-tour-dont-show')).toBeChecked();
  await page.keyboard.press('Escape');
  await expect(modal).toBeHidden();
});

