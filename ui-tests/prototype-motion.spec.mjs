import { expect, test } from '@playwright/test';
import { readFileSync } from 'node:fs';

// The app must move like the approved prototype (owner, 2026-12-19; plan 2026-12-19-redesign-phase-b-start, Task B1).
// The pixel test (prototype-parity) runs with reduced motion, so it never sees an animation. This one does the same
// clicks in both windows with motion on and records every animation and transition that runs after each click.
const PROTOTYPE = new URL('../design/mocks/officekit-app-prototype.html', import.meta.url).href;
const APP_WINDOW = readFileSync(new URL('../ui/app-window.css', import.meta.url), 'utf8');

async function prepare(page) {
  await page.setViewportSize({ width: 1220, height: 820 });
  await page.addInitScript(() => { Math.random = () => 0.5; });
  // Fonts do not change what animates; both pages skip the network.
  await page.route('https://fonts.googleapis.com/**', route => route.fulfill({ contentType: 'text/css', body: '' }));
  await page.route('https://fonts.gstatic.com/**', route => route.fulfill({ body: '' }));
}

// One key per running animation: what it animates, on which element, for how long. Only the window and the screen
// on show count; the prototype's review panel (#scenes) is not part of the app.
function record() {
  window.__motion = new Set();
  const describe = a => {
    const t = a.effect && a.effect.target;
    if (!t || t.closest('#scenes')) return null;
    // The sample running job ticks once a second from each page's own load; no click moves its bar.
    if (t.matches('.prog > i')) return null;
    // Only what the click starts: some screens redraw on a timer, which replays their entrance at any moment.
    if (a.startTime != null && a.startTime < window.__since) return null;
    // The screen being left still settles for a moment as it hides, at times that vary from run to run.
    const view = t.closest('#scroll > .view');
    if (view && !view.classList.contains('on')) return null;
    const el = `${t.tagName.toLowerCase()}${t.id ? '#' + t.id : ''}${t.classList[0] ? '.' + t.classList[0] : ''}`;
    const kind = a.animationName ? 'css ' + a.animationName : a.transitionProperty ? 'transition ' + a.transitionProperty : 'script';
    return `${kind} ${el} ${Math.round(a.effect.getTiming().duration || 0)}ms`;
  };
  const frame = () => { for (const a of document.getAnimations()) { const k = describe(a); if (k) window.__motion.add(k); } requestAnimationFrame(frame); };
  frame();
}

// Clicks are sent to the element without moving the pointer: a moving pointer starts and ends hover fades on
// whatever lies under it, at moments that vary from run to run. Hover rules are the prototype's own CSS, unchanged.
const STEPS = [
  ['All tools', p => p.locator('.ni[data-nav="tools"]').dispatchEvent('click')],
  ['a tool', p => p.locator('[data-tool="loan_emi"]:visible').first().dispatchEvent('click')],
  ['Activity', p => p.locator('.ni[data-nav="activity"]').dispatchEvent('click')],
  ['Settings', p => p.locator('.ni[data-nav="settings"]').dispatchEvent('click')],
  ['Home', p => p.locator('.ni[data-nav="start"]').dispatchEvent('click')],
  ['a Home fact', p => p.locator('[data-fact="batt"]').dispatchEvent('click')],
  ['closing the fact', p => p.keyboard.press('Escape')],
  ['⌘K', async p => { await p.keyboard.press('Meta+k'); await p.waitForTimeout(300); await p.keyboard.type('pdf'); }],
  ['closing ⌘K', p => p.keyboard.press('Escape')],
  ['the ? menu', p => p.locator('#helpbtn').dispatchEvent('click')],
  ['closing the ? menu', p => p.keyboard.press('Escape')],
  // Home no longer repeats the ask (owner, 2026-12-20): the top-bar Activate button is the one way in.
  ['Activate', p => p.locator('#pg-pill').dispatchEvent('click')],
];

async function motion(page) {
  await page.evaluate(record);
  const seen = {};
  for (const [name, act] of STEPS) {
    await page.evaluate(() => { window.__motion.clear(); window.__since = document.timeline.currentTime; });
    await act(page);
    await page.waitForTimeout(700);
    seen[name] = (await page.evaluate(() => [...window.__motion])).sort();
  }
  return seen;
}

test('every click animates in the app exactly as in the prototype', async ({ browser }, info) => {
  test.skip(info.project.name !== 'desktop-webkit', 'one window size is enough for motion');
  test.setTimeout(90_000);
  const proto = await browser.newPage();
  await prepare(proto);
  await proto.goto(PROTOTYPE);
  await proto.addStyleTag({ content: APP_WINDOW });
  await proto.waitForTimeout(800);
  const app = await (await browser.newContext({ baseURL: info.project.use.baseURL })).newPage();
  await prepare(app);
  await app.goto('/fixture/?fixture=prototype');
  await app.waitForTimeout(800);

  const [expected, actual] = [await motion(proto), await motion(app)];
  for (const [name] of STEPS) expect(actual[name], `motion after ${name}`).toEqual(expected[name]);
  // A step that animates nothing proves nothing: most steps must move something.
  expect(STEPS.filter(([name]) => expected[name].length > 0).length).toBeGreaterThanOrEqual(10);
});
