import {test, expect} from '@playwright/test';
import {writeFile} from 'node:fs/promises';
import {setTheme} from './theme-helper.mjs';

test.beforeEach(async ({page}) => {
  await page.route('**/api/**', route => {
    const url = new URL(route.request().url());
    return route.continue({url:`http://127.0.0.1:19873${url.pathname}${url.search}`,
      headers:{...route.request().headers(), authorization:`Bearer ${process.env.OFFICEKIT_UI_TEST_TOKEN}`}});
  });
  await page.goto('/');
  await expect(page.locator('#tool-gallery-status')).not.toHaveText('Loading tools…');
});

test('search fields focus their single outer border without an inner ring or layout shift', async ({page}, testInfo) => {
  // The Tools page's own search field is hidden; the title-bar Quick Search palette is the visible search
  // field ("the Tools page's own search field is hidden (the top search feeds it)", PR #46, decision 16).
  for (const theme of ['light', 'dark']) {
    await setTheme(page, theme);
    await page.evaluate(() => switchTab('tools'));
    await expect(page.locator('label:has(#tool-gallery-search)')).toHaveClass(/ok-visually-hidden/);
    await page.locator('#global-search-trigger').click();
    for (const selector of ['#global-search-input']) {
      const tab = 'palette';
      const field = page.locator(selector);
      await expect(field).toBeFocused();
      await field.blur();
      const before = await field.boundingBox();
      await field.focus();
      const style = await field.evaluate(input => {
        const outer = input.closest('.ok-composite-field');
        const computed = getComputedStyle(input);
        const sample = document.createElement('span'); sample.style.color = 'var(--ok-focus)'; document.body.append(sample);
        const focus = getComputedStyle(sample).color; sample.remove();
        return {hasOuter:!!outer, outline:computed.outlineStyle, shadow:computed.boxShadow,
          background:computed.backgroundColor, border:outer && getComputedStyle(outer).borderColor,
          outerOutline:outer && getComputedStyle(outer).outlineStyle, focus};
      });
      expect(style.hasOuter).toBe(true);
      expect(style.outline).toBe('none');
      expect(style.outerOutline).toBe('none');
      expect(style.shadow).toBe('none');
      expect(style.background).toBe('rgba(0, 0, 0, 0)');
      expect(style.border).toBe(style.focus);
      const after = await field.boundingBox();
      expect(after.width).toBe(before.width); expect(after.height).toBe(before.height);
      await page.screenshot({path:testInfo.outputPath(`${tab}-focus-${theme}.png`)});
    }
    await page.keyboard.press('Escape');
    await expect(page.locator('#search-modal')).toBeHidden();
  }
});

test('buttons, checkboxes and ranges retain visible keyboard focus', async ({page}) => {
  for (const theme of ['light','dark']) {
    await setTheme(page, theme);
    await page.keyboard.press('Tab');
    await page.locator('#global-search-trigger').focus();
    await expect(page.locator('#global-search-trigger')).toHaveCSS('outline-style', 'solid');
    await page.evaluate(() => selectSearchTool('password_generator'));
    for (const selector of ['#password-symbols', '#password-length-range']) {
      const field=page.locator(selector);
      await field.focus();
      await expect(field).toBeFocused();
      await expect(field).toHaveCSS('outline-style', 'solid');
    }
  }
});

test('every allowed registry tool and shell screen uses a visible border-only text-field focus cue', async ({page}, testInfo) => {
  test.setTimeout(180_000);
  const registry = await page.evaluate(async () => {
    await loadToolGallery();
    return {tools:allToolsCache.map(tool => ({id:tool.id, destination:OFFICEKIT_TOOL_DESTINATIONS[tool.id]}))};
  });
  const tools = registry.tools.filter(tool => tool.destination);
  expect(tools.length).toBeGreaterThan(0);
  const shells = ['home','tools','recents','favorites','history','quick-stats','pricing'];
  const matrix = [];
  for (const theme of ['light','dark']) {
    await setTheme(page, theme);
    for (const route of [...shells.map(tab => ({tab})), ...tools]) {
      const opened = await page.evaluate(route => route.id ? selectSearchTool(route.id) : switchTab(route.tab), route);
      if (opened === false) { matrix.push({theme, route:route.id || route.tab, status:'excluded'}); continue; }
      const result = await page.evaluate(async () => {
        // Visually hidden fields (such as the Tools page's own search, fed by the title-bar search) are not shown.
        const visible = field => field.getClientRects().length && !field.disabled && !field.closest('.ok-visually-hidden') && getComputedStyle(field).visibility !== 'hidden';
        const active = [...document.querySelectorAll('#app-main > section[id^="tab-"]')].find(section => section.getClientRects().length);
        const closedDetails = [...(active || document.querySelector('#app-main')).querySelectorAll('details:not([open])')];
        for (const details of closedDetails) details.open = true;
        // A daisyUI collapse reveals its content with a short visibility transition; let it finish before focusing.
        // Transitions in a subtree that is not rendered never advance, so the settle wait is bounded.
        await Promise.race([
          Promise.all(closedDetails.flatMap(details => details.getAnimations({subtree:true}))
            .filter(animation => animation instanceof CSSTransition)
            .map(animation => animation.finished.catch(() => {}))),
          new Promise(resolve => setTimeout(resolve, 1000)),
        ]);
        const selector = 'input:not([type="checkbox"]):not([type="radio"]):not([type="range"]):not([type="color"]):not([type="file"]), select, textarea';
        const fields = [...(active || document.querySelector('#app-main')).querySelectorAll(selector)].filter(visible);
        const sample = document.createElement('span'); sample.style.color='var(--ok-focus)'; document.body.append(sample);
        const focus = getComputedStyle(sample).color; sample.remove();
        const measurements = fields.map((field, index) => {
          const before = field.getBoundingClientRect();
          field.focus({preventScroll:true});
          const host = field.closest('.ok-composite-field') || field;
          const style = getComputedStyle(host), inner = getComputedStyle(field), after = field.getBoundingClientRect();
          return {id:field.id || `${field.tagName.toLowerCase()}-${index}`, tag:field.tagName,
            focused:document.activeElement === field, border:style.borderColor, focus,
            borderWidth:parseFloat(style.borderTopWidth), outline:inner.outlineStyle,
            hostOutline:style.outlineStyle, shadow:inner.boxShadow,
            shifted:before.width !== after.width || before.height !== after.height};
        });
        for (const details of closedDetails) details.open = false;
        return measurements;
      });
      matrix.push({theme, route:route.id || route.tab, destination:route.destination || route.tab, fields:result,
        status:result.every(field => field.focused && field.border === field.focus && field.borderWidth >= 1 &&
          field.outline === 'none' && field.hostOutline === 'none' && field.shadow === 'none' && !field.shifted) ? 'passed' : 'failed'});
    }
  }
  const evidence=JSON.stringify({registry,matrix},null,2);
  await writeFile(testInfo.outputPath('focus-registry-matrix.json'),evidence);
  await testInfo.attach('focus-registry-matrix', {body:evidence, contentType:'application/json'});
  const failures=matrix.filter(row => row.status === 'failed').map(row => ({route:row.route, theme:row.theme,
    fields:row.fields.filter(field => !field.focused || field.border !== field.focus || field.borderWidth < 1 || field.outline !== 'none' || field.hostOutline !== 'none' || field.shadow !== 'none' || field.shifted)}));
  expect(failures).toEqual([]);
});
