import { expect, test } from '@playwright/test';
import { setTheme } from './theme-helper.mjs';

// Layout audit of every Settings category (owner report, 2026-12-10): in light and dark, at a wide (1280) and a narrow
// (420) window, no settings row, card heading, button or select overflows its box, a row's copy never overlaps its
// controls, and a card's heading never overlaps its first row. Plus the two reported cases: the Transcript history
// card (heading squeezed into a grid column over its rows) and Record shortcut (button narrower than its label).

const VIEWPORTS = [{ width: 1280, height: 900 }, { width: 420, height: 900 }];
const THEMES = ['light', 'dark'];
const RECORD_LABELS = ['Record shortcut', 'Change shortcut', 'Press shortcut… (Esc to cancel)'];
// Categories whose cards are mostly their own markup and may draw no .ok-gs-row (Clipboard shows
// only its feature switch row, depending on native state); every other category must show a row
// before it is audited. Any rows these panes do draw are still audited.
const NO_GS_ROWS = new Set(['agents', 'clipboard', 'ergonomics']);

// A native side where every Settings category renders its rows: set up, a custom dictation key, a mix of permissions.
async function mockNative(page) {
  await page.addInitScript(() => {
    const state = {
      saved: { setupDone: true, setupVersion: 1, setupCompletedAt: '2026-10-23', modelId: 'parakeet_v3' },
      desktop: { enabled: true, openAtLogin: false, windowsEnabled: true },
    };
    const captureBar = {
      version: 1, enabled: true, sources: { shortcut: true, folder: true, clipboard: false }, autoAction: { kind: 'convert', format: 'webp' },
      closeAfterSeconds: 30, keepOriginalsDays: 7, corner: 'bottom-right', trimCopiedText: false,
      privacy: { maskStyle: 'partial', maskFaces: true, maskBarcodes: true, maskNew: false },
    };
    const storage = { version: 1, autoCheck: true, frequencyDays: 7, freePercent: 10, safeGb: 10, scope: 'system', olderThanDays: 90, skipFolders: ['/Users/me/VMs'] };
    window.__TAURI__ = { core: { invoke: async (command, args = {}) => {
      switch (command) {
        case 'officekit_api_token': return 'test-token-with-32-characters-min';
        case 'dictation_microphone_permission': return { permission: 'granted' };
        case 'dictation_accessibility_permission': return { permission: 'denied' };
        case 'dictation_screen_recording_permission': return { permission: 'undetermined' };
        case 'calendar_permission_status': return { permission: 'undetermined' };
        case 'dictation_model_status': return { model_id: 'parakeet_v3', state: 'not_installed', message: '' };
        case 'app_settings_status': return state.saved;
        case 'app_settings_save': state.saved = { ...state.saved, ...args.update }; return state.saved;
        // A custom key combination, so Settings › Dictation shows the Record shortcut row.
        case 'dictation_hotkey_status': return { state: 'disabled', key: 'custom', custom_binding: null };
        case 'global_desktop_status': return { available: true, settings: state.desktop };
        case 'quick_controls_status': return { clipboardHistory: true, speechToText: false, windowManager: true, ergonomics: false, launcher: true, desktops: true };
        case 'finder_open_in_status': return false;
        case 'crash_restart_status': return false;
        case 'capture_bar_settings': return JSON.parse(JSON.stringify(captureBar));
        case 'capture_bar_screenshot_folder': return { displayPath: '/Users/me/Desktop' };
        case 'storage_settings_get': return storage;
        case 'agent_helper_status': return { available: true, path: '/Applications/OfficeKit.app/Contents/Resources/binaries/officekit-media' };
        case 'agent_settings_read': return { settings: { version: 1 }, defaults: { allowed_dirs: ['/Users/me/Documents'], output_dir: '/Users/me/OfficeKit Output' } };
        case 'agent_skill_status': return { targets: [{ id: 'claude-code', label: 'Claude Code', path: '/Users/me/.claude/skills/officekit/SKILL.md', present: true, state: 'not-installed' }] };
        default: return null;
      }
    } } };

    // Returns one line per layout problem in the Settings pane on screen (empty when the pane is clean).
    window.__okSettingsLayoutAudit = () => {
      const pane = document.querySelector('[data-settings-pane]:not([hidden])');
      if (!pane) return ['no Settings pane is shown'];
      const shown = element => element.getClientRects().length > 0 && getComputedStyle(element).visibility !== 'hidden';
      const box = element => element.getBoundingClientRect();
      const overlaps = (a, b) => Math.min(a.right, b.right) - Math.max(a.left, b.left) > 1 && Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top) > 1;
      // Text cut on purpose (an ellipsis) is not an overflow.
      const overflows = element => getComputedStyle(element).textOverflow !== 'ellipsis' && element.scrollWidth > element.clientWidth + 1;
      const name = element => `${element.tagName.toLowerCase()}${element.id ? `#${element.id}` : ''}${[...element.classList].map(c => `.${c}`).join('')} "${(element.textContent || '').trim().replace(/\s+/g, ' ').slice(0, 40)}"`;
      const problems = [];
      for (const row of pane.querySelectorAll('.ok-gs-row')) {
        if (!shown(row)) continue;
        if (overflows(row)) problems.push(`row overflows: ${name(row)}`);
        const tool = row.querySelector(':scope > .ok-gs-tool');
        const copy = row.querySelector(':scope > .ok-setup-copy') || tool?.querySelector(':scope > .ok-setup-copy');
        const controls = [...row.children, ...(tool ? tool.children : [])]
          .filter(child => child !== tool && !child.classList.contains('ok-setup-copy') && shown(child));
        const rowBox = box(row);
        for (const control of controls) {
          if (copy && overlaps(box(copy), box(control))) problems.push(`copy overlaps control in ${name(row)}: ${name(control)}`);
          const controlBox = box(control);
          if (controlBox.left < rowBox.left - 1 || controlBox.right > rowBox.right + 1) problems.push(`control leaves its row: ${name(control)}`);
        }
      }
      for (const card of pane.querySelectorAll('.ok-gs-card')) {
        if (!shown(card)) continue;
        const head = card.querySelector(':scope > .ok-gs-head');
        const heading = head?.querySelector('h2') || card.querySelector(':scope > h2');
        if (heading && overflows(heading)) problems.push(`card heading overflows: ${name(heading)}`);
        const top = head || heading;
        const firstRow = [...card.querySelectorAll('.ok-gs-row')].find(shown);
        if (top && firstRow && (overlaps(box(top), box(firstRow)) || box(firstRow).top < box(top).bottom - 1)) {
          problems.push(`card heading overlaps its first row: ${name(heading || top)}`);
        }
      }
      for (const control of pane.querySelectorAll('button, select')) {
        if (shown(control) && overflows(control)) problems.push(`label overflows: ${name(control)}`);
      }
      return problems;
    };
  });
}

async function openSettings(page) {
  await page.route('**/api/**', route => {
    const url = new URL(route.request().url());
    return route.continue({
      url: `http://127.0.0.1:${process.env.OFFICEKIT_UI_TEST_API_PORT || '19873'}${url.pathname}${url.search}`,
      headers: { ...route.request().headers(), authorization: `Bearer ${process.env.OFFICEKIT_UI_TEST_TOKEN}` },
    });
  });
  await page.goto('/');
  // Startup can still send the window Home just after load, so open Settings until it stays shown.
  await expect(async () => {
    await page.evaluate(() => switchTab('settings'));
    await expect(page.locator('#tab-settings')).toBeVisible({ timeout: 1000 });
  }).toPass();
  await expect(page.locator('#general-settings')).toContainText('Setup done');
}

async function showCategory(page, category) {
  await page.evaluate(id => window.officekitOpenSettings(id), category);
  await expect(page.locator(`[data-settings-pane="${category}"]`)).toBeVisible();
}

const audit = page => page.evaluate(() => window.__okSettingsLayoutAudit());

// The audit must be able to fail: squeeze one row button narrower than its label and it is reported.
test('the layout audit reports a row button whose label overflows', async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== 'desktop-webkit', 'this spec sets its own window sizes');
  await mockNative(page);
  await page.setViewportSize(VIEWPORTS[0]);
  await openSettings(page);
  await showCategory(page, 'dictation');
  const row = page.locator('#dictation-custom-hotkey-controls');
  await row.evaluate(element => element.classList.remove('hidden'));
  await expect(page.locator('#dictation-hotkey-record')).toBeVisible();
  await expect.poll(() => audit(page)).toEqual([]);
  await page.addStyleTag({ content: '#dictation-hotkey-record { white-space: normal !important; width: 40px !important; min-width: 0 !important; max-width: 40px !important; }' });
  await expect.poll(() => audit(page)).toContainEqual(expect.stringMatching(/^label overflows: button#dictation-hotkey-record/));
});

for (const theme of THEMES) {
  for (const viewport of VIEWPORTS) {
    test(`every Settings category lays out cleanly · ${theme} · ${viewport.width}px`, async ({ page }, testInfo) => {
      test.skip(testInfo.project.name !== 'desktop-webkit', 'this spec sets its own window sizes');
      test.setTimeout(90_000);
      await mockNative(page);
      await page.setViewportSize(VIEWPORTS[0]);
      await openSettings(page);
      await setTheme(page, theme);
      await page.setViewportSize(viewport);
      const categories = await page.evaluate(() => window.officekitSettings.CATEGORIES.map(category => category.id));
      expect(categories.length).toBeGreaterThan(5);
      for (const category of categories) {
        await showCategory(page, category);
        // Panes fill in after their native reads. An empty pane has nothing to flag, so wait for a row to show first.
        const pane = page.locator(`[data-settings-pane="${category}"]`);
        if (NO_GS_ROWS.has(category)) await expect(pane, `Settings › ${category} is shown`).toBeVisible();
        else await expect(pane.locator('.ok-gs-row:visible').first(), `Settings › ${category} shows its rows`).toBeVisible();
        await expect.poll(() => audit(page), { message: `Settings › ${category} (${theme}, ${viewport.width}px)`, timeout: 5_000 }).toEqual([]);
      }
    });

    test(`Dictation › Transcript history: heading on top, then two full-width rows · ${theme} · ${viewport.width}px`, async ({ page }, testInfo) => {
      test.skip(testInfo.project.name !== 'desktop-webkit', 'this spec sets its own window sizes');
      await mockNative(page);
      await page.setViewportSize(VIEWPORTS[0]);
      await openSettings(page);
      await setTheme(page, theme);
      await page.setViewportSize(viewport);
      await showCategory(page, 'dictation');
      const card = page.locator('#dictation-history-settings');
      await card.scrollIntoViewIfNeeded();
      const layout = await card.evaluate(section => {
        const style = getComputedStyle(section);
        const content = section.clientWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight);
        const head = section.querySelector(':scope > .ok-gs-head').getBoundingClientRect();
        const heading = section.querySelector('h2');
        const range = document.createRange();
        range.selectNodeContents(heading);
        const lines = new Set([...range.getClientRects()].map(rect => Math.round(rect.top))).size;
        const rows = [...section.querySelectorAll(':scope > .ok-gs-row')].map(row => row.getBoundingClientRect());
        return {
          columns: style.gridTemplateColumns.trim().split(/\s+/).length,
          content, headWidth: head.width, headBottom: head.bottom, headingLines: lines,
          rows: rows.map(rect => ({ top: rect.top, bottom: rect.bottom, width: rect.width })),
        };
      });
      expect(layout.columns, 'the card is one column').toBe(1);
      expect(layout.headingLines, '"Transcript history" stays on one line').toBe(1);
      expect(Math.abs(layout.headWidth - layout.content)).toBeLessThanOrEqual(2);
      expect(layout.rows).toHaveLength(2);
      for (const row of layout.rows) expect(Math.abs(row.width - layout.content), 'each row spans the card').toBeLessThanOrEqual(2);
      expect(layout.rows[0].top).toBeGreaterThanOrEqual(layout.headBottom - 1);
      expect(layout.rows[1].top, 'the rows are stacked, not side by side').toBeGreaterThanOrEqual(layout.rows[0].bottom - 1);
    });

    test(`Dictation › Custom key combination: the button is as wide as its label · ${theme} · ${viewport.width}px`, async ({ page }, testInfo) => {
      test.skip(testInfo.project.name !== 'desktop-webkit', 'this spec sets its own window sizes');
      await mockNative(page);
      await page.setViewportSize(VIEWPORTS[0]);
      await openSettings(page);
      await setTheme(page, theme);
      await page.setViewportSize(viewport);
      await showCategory(page, 'dictation');
      const row = page.locator('#dictation-custom-hotkey-controls');
      const button = page.locator('#dictation-hotkey-record');
      // The native mock reports a custom key; show the row the way the status refresh does for it, whenever that runs.
      await row.evaluate(element => element.classList.remove('hidden'));
      await expect(row).toBeVisible();
      await expect(button).toHaveClass(/\bok-row-action\b/);
      for (const label of RECORD_LABELS) {
        const measured = await button.evaluate((element, text) => {
          element.textContent = text;
          const copy = element.parentElement.querySelector(':scope > .ok-setup-copy').getBoundingClientRect();
          const self = element.getBoundingClientRect();
          const parent = element.parentElement.getBoundingClientRect();
          return {
            scrollWidth: element.scrollWidth, clientWidth: element.clientWidth, whiteSpace: getComputedStyle(element).whiteSpace,
            overlap: Math.min(copy.right, self.right) - Math.max(copy.left, self.left) > 1 && Math.min(copy.bottom, self.bottom) - Math.max(copy.top, self.top) > 1,
            inside: self.left >= parent.left - 1 && self.right <= parent.right + 1,
          };
        }, label);
        expect(measured.whiteSpace, label).toBe('nowrap');
        expect(measured.scrollWidth, `"${label}" fits its button`).toBeLessThanOrEqual(measured.clientWidth + 1);
        expect(measured.overlap, `"${label}" does not cover the copy`).toBe(false);
        expect(measured.inside, `"${label}" stays inside its row`).toBe(true);
      }
      // With any other key the row is hidden: the Tailwind hidden class wins over the row's own display.
      await row.evaluate(element => element.classList.add('hidden'));
      await expect(row).toBeHidden();
    });
  }
}
