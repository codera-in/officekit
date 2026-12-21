import { expect, test } from '@playwright/test';
import { readFileSync, writeFileSync } from 'node:fs';

// The app must look exactly like the approved prototype (owner, 2026-12-19; plan 2026-12-19-redesign-port-prototype,
// Task A4). Each scene is opened the same way in both, the prototype's window and the app's window are captured at
// the same size, and the two pictures are compared pixel by pixel. The prototype is the committed, approved build
// (design/mocks/officekit-app-prototype.html), so the comparison stays against what the owner approved.
const PROTOTYPE = new URL('../design/mocks/officekit-app-prototype.html', import.meta.url).href;
const FONTS = new URL('../dist-ui/assets/fonts/', import.meta.url);
const SIZE = { width: 1220, height: 820 };
// The prototype's own sample clock ("Fri 18 Dec 10:40"), so the sample readings and dates match.
const FROZEN = new Date('2026-12-18T10:40:00').getTime();
// The prototype gets the app's own window rules (ui/app-window.css): its window fills the page at whole pixels, as
// the app's does. Those rules place the frame; they do not touch anything inside the window.
const APP_WINDOW = readFileSync(new URL('../ui/app-window.css', import.meta.url), 'utf8');
// About 100 of the window's million pixels. A one-word letter-spacing change moves ~735, so it fails. Start's live
// graph lines are left out (see below).
const MAX_DIFF = 0.0001;

async function prepare(page) {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.clock.setFixedTime(FROZEN);
  // A constant: the sample readings then come out the same however many draws each page makes before it paints.
  await page.addInitScript(() => { Math.random = () => 0.5; });
  // The prototype loads its fonts from Google; both pages get the app's bundled files instead.
  await page.route('https://fonts.googleapis.com/**', route => route.fulfill({ contentType: 'text/css', body: [
    ['Instrument Sans', 'instrument-sans-latin-wght-normal.woff2', '400 700'],
    ['Bricolage Grotesque', 'bricolage-grotesque-latin-wght-normal.woff2', '200 800'],
    ['Spline Sans Mono', 'spline-sans-mono-latin-wght-normal.woff2', '300 700'],
  ].map(([family, file, weight]) => `@font-face{font-family:'${family}';font-weight:${weight};src:url(https://fonts.gstatic.com/ok/${file}) format('woff2')}`).join('\n') }));
  await page.route('https://fonts.gstatic.com/ok/*', route => route.fulfill({ contentType: 'font/woff2', body: readFileSync(new URL(route.request().url().split('/').pop(), FONTS)) }));
}

async function openPrototype(page, hash = '') {
  await page.setViewportSize(SIZE);
  await prepare(page);
  await page.goto(PROTOTYPE + hash);
  await page.addStyleTag({ content: APP_WINDOW });
  await page.waitForTimeout(600);
}

async function openApp(page, hash = '') {
  await page.setViewportSize(SIZE);
  await prepare(page);
  await page.goto('/fixture/?fixture=prototype' + hash);
  await page.waitForTimeout(600);
}

// Same clicks in both windows; the scenes Phase A owns. Later phases add theirs.
// A scene reached by the page's own address instead of a click.
const HASH = { 'home for a new user': '#new-user' };
const SCENES = {
  home: async () => {},
  'home for a new user': async () => {},
  tools: async win => { await win.locator('.ni[data-nav="tools"]').click(); },
  group: async win => { await win.locator('.side [data-cat]').first().click(); },
  tool: async win => { await win.locator('.ni[data-nav="tools"]').click(); await win.locator('[data-tool="loan_emi"]:visible').first().click(); },
  activity: async win => { await win.locator('.ni[data-nav="activity"]').click(); },
  history: async win => { await win.locator('.ni[data-nav="history"]').click(); },
  settings: async win => { await win.locator('.ni[data-nav="settings"]').click(); },
};

// Pixels whose colour differs by more than a rounding step, as a share of the picture; and a picture of where.
async function compare(page, a, b) {
  return page.evaluate(async ([pa, pb]) => {
    const load = async src => { const image = new Image(); image.src = `data:image/png;base64,${src}`; await image.decode(); return image; };
    const [ia, ib] = await Promise.all([load(pa), load(pb)]);
    if (ia.width !== ib.width || ia.height !== ib.height) return { ratio: 1, size: `${ia.width}×${ia.height} vs ${ib.width}×${ib.height}` };
    const canvas = Object.assign(document.createElement('canvas'), { width: ia.width, height: ia.height });
    const g = canvas.getContext('2d');
    g.drawImage(ia, 0, 0); const da = g.getImageData(0, 0, ia.width, ia.height);
    g.drawImage(ib, 0, 0); const db = g.getImageData(0, 0, ia.width, ia.height);
    let differing = 0;
    for (let i = 0; i < da.data.length; i += 4) {
      const off = Math.max(Math.abs(da.data[i] - db.data[i]), Math.abs(da.data[i + 1] - db.data[i + 1]), Math.abs(da.data[i + 2] - db.data[i + 2]));
      if (off > 16) { differing += 1; db.data[i] = 255; db.data[i + 1] = 0; db.data[i + 2] = 80; }
    }
    g.putImageData(db, 0, 0);
    return { ratio: differing / (da.data.length / 4), diff: canvas.toDataURL('image/png').split(',')[1] };
  }, [a.toString('base64'), b.toString('base64')]);
}

for (const theme of ['light', 'dark']) {
  for (const [scene, go] of Object.entries(SCENES)) {
    test(`${scene} (${theme}) looks exactly like the approved prototype`, async ({ browser }, info) => {
      test.skip(info.project.name !== 'desktop-webkit', 'one size: the prototype window\'s own');
      test.setTimeout(60_000);
      const context = await browser.newContext({ colorScheme: theme });
      const proto = await context.newPage();
      const app = await context.newPage();
      await openPrototype(proto, HASH[scene]);
      await openApp(app, HASH[scene]);
      if (theme === 'dark') {
        // The prototype's theme switch is in its review header, outside the window (the frame covers it).
        await proto.locator('#theme [data-t="dark"]').dispatchEvent('click');
        await app.evaluate(() => { document.documentElement.dataset.theme = 'dark'; });
      }
      await go(proto.locator('#win'));
      await go(app.locator('#win'));
      await proto.waitForTimeout(900);
      await app.waitForTimeout(900);
      // Start's live lines step once a second from each page's own load, so the two pages are never on the same
      // tick. The lines are the prototype's own drawing code; their grid and scale still compare.
      // The sample running job's progress steps the same way, so its bar's fill and its count are left out too.
      for (const page of [proto, app]) await page.addStyleTag({ content: '#d-cpug path:nth-child(n+2), #d-netg path:nth-child(n+2), .prog > i, .prog + .ok-tmeta, .hp-run .hp-tx > span { visibility: hidden; }' });
      const expected = await proto.screenshot({ animations: 'disabled' });
      const actual = await app.screenshot({ animations: 'disabled' });
      const { ratio, size, diff } = await compare(app, expected, actual);
      if (ratio > MAX_DIFF) {
        writeFileSync(info.outputPath('prototype.png'), expected);
        writeFileSync(info.outputPath('app.png'), actual);
        if (diff) writeFileSync(info.outputPath('diff.png'), Buffer.from(diff, 'base64'));
      }
      expect(size ?? '', 'same picture size').toBe('');
      expect(ratio, `share of pixels that differ from the prototype (${scene}, ${theme})`).toBeLessThanOrEqual(MAX_DIFF);
      await context.close();
    });
  }
}
