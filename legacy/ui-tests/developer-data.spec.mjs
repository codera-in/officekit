import { expect, test } from '@playwright/test';
import { routeAuthenticatedApi, waitForAppReady } from './authenticated-app.mjs';

// UI item 21 (approved mock developer-data-tools, 2026-12-04): Compare > Text, Developer utilities > Timestamp, Text and UUID,
// QR code in Images, and "Developer & network" with four tools. Uses the OFFICEKIT_UI_TEST_* ports from the environment.
const SHOTS = process.env.OFFICEKIT_UI_SHOTS_DIR;
let pageErrors;

async function start(page, theme = 'light') {
  pageErrors = [];
  page.on('pageerror', error => pageErrors.push(error.message));
  await routeAuthenticatedApi(page);
  await page.goto('/');
  await waitForAppReady(page);
  await page.evaluate(value => {
    document.documentElement.dataset.theme = value;
    window.__copied = [];
    window.__saved = [];
    window.officekitCopyResultText = async text => { window.__copied.push(text); };
    window.officekitDownloadResultBlob = async (blob, name) => { window.__saved.push({ name, type: blob.type, size: blob.size, text: blob.type.startsWith('text') || blob.type.includes('svg') ? await blob.text() : '' }); };
  }, theme);
}
const open = (page, id) => page.evaluate(toolId => selectSearchTool(toolId), id);
const shot = async (page, name) => { if (SHOTS) await page.screenshot({ path: `${SHOTS}/${name}.png` }); };
// AGENTS.md Button Limit: in-text links, row actions, tabs and segmented toggles are not counted.
const counted = (page, selector) => page.locator(selector).evaluate(root => [...root.querySelectorAll('button')]
  .filter(button => button.getClientRects().length && !button.closest('[hidden]'))
  .filter(button => !button.matches('.ok-text-link, .ok-segment, .ok-row-action, [role="tab"], [aria-pressed]') && !button.closest('summary'))
  .map(button => button.textContent.trim()));
const copied = page => page.evaluate(() => window.__copied);

test.beforeEach(async ({ page }) => { await start(page); });
test.afterEach(() => expect(pageErrors).toEqual([]));

const ORIGINAL = '{\n "name": "officekit",\n "version": "1.0.151", "port": 8765,\n "beta": true, "tags": ["mac", "local"]\n}';
const CHANGED = '{\n "port": 8765,\n "version": "1.0.152", "name": "officekit",\n "tags": ["mac", "local",\n "fast"] }';

test.describe('Compare > Text', () => {
  test('both sides JSON: compared by structure, key order ignored, changes listed by path', async ({ page }) => {
    await open(page, 'text_diff');
    await expect(page.locator('#ft-compare-tab-text')).toHaveAttribute('aria-selected', 'true');
    await expect(page.locator('#file-tool-title')).toHaveText('Compare');
    expect(await counted(page, '#file-tools')).toEqual(['Copy changes']);
    await expect(page.locator('#ct-copy')).toBeDisabled();
    await page.locator('#ct-original').fill(ORIGINAL);
    await page.locator('#ct-changed').fill(CHANGED);
    await expect(page.locator('#ct-note')).toContainText('Both are JSON · compared by structure, key order ignored');
    await expect(page.locator('#ct-views [data-view="changes"]')).toHaveText('Changes 3');
    const rows = await page.locator('#ct-result tbody tr').allTextContents();
    expect(rows).toEqual(['/betaremoved', '/tags/2added "fast"', '/version"1.0.151" → "1.0.152"']);
    await expect(page.locator('#ct-result')).toContainText('Key order can differ without counting as a change.');
    await shot(page, 'compare-json');
    await page.locator('#ct-copy').click();
    const [patch] = await copied(page);
    expect(patch).toBe('/beta: removed\n/tags/2: added "fast"\n/version: "1.0.151" → "1.0.152"\n');
  });

  test('Markdown export is chosen in the info note and views switch', async ({ page }) => {
    await open(page, 'json_compare');
    await page.locator('#ct-original').fill('{"a":1,"b":2}');
    await page.locator('#ct-changed').fill('{"b":3,"a":1}');
    await expect(page.locator('#ct-views [data-view="changes"]')).toHaveText('Changes 1');
    await page.locator('#file-tools .ok-devlive-about summary').click();
    await page.locator('#ct-format').selectOption('markdown');
    await page.locator('#ct-copy').click();
    expect((await copied(page))[0]).toContain('| Where | Change |');
    expect((await copied(page))[0]).toContain('| /b |');
    await page.locator('#ct-views [data-view="side"]').click();
    await expect(page.locator('#ct-result .ok-ct-lines')).toBeVisible();
    await page.locator('#ct-views [data-view="plain"]').click();
    await expect(page.locator('#ct-result .ok-ct-lines')).toBeVisible();
  });

  test('plain text is a line diff with a patch and a plain-text view', async ({ page }) => {
    await open(page, 'text_diff');
    await page.locator('#ct-original').fill('one\ntwo\nthree');
    await page.locator('#ct-changed').fill('one\n2\nthree\nfour');
    await expect(page.locator('#ct-note')).toContainText('Compared line by line');
    await expect(page.locator('#ct-result')).toContainText('1 changed · 1 added');
    await expect(page.locator('#ct-views [data-view="changes"]')).toHaveText(/Changes [0-9]+/);
    await page.locator('#ct-views [data-view="side"]').click();
    await expect(page.locator('#ct-result .ok-ct-lines [role="row"]').first()).toBeVisible();
    await page.locator('#ct-views [data-view="plain"]').click();
    await expect(page.locator('#ct-result .ok-ct-patch')).toContainText('-two');
    await shot(page, 'compare-text');
    await page.locator('#ct-copy').click();
    expect((await copied(page))[0]).toContain('+four');
    await page.locator('#file-tools .ok-devlive-about summary').click();
    await page.locator('#ct-format').selectOption('markdown');
    await page.locator('#ct-copy').click();
    expect((await copied(page))[1]).toMatch(/^```diff\n/);
  });

  test('one side that is not JSON falls back to a line diff, equal texts say so, and invalid input is bounded', async ({ page }) => {
    await open(page, 'text_diff');
    await page.locator('#ct-original').fill('{"a":1}');
    await page.locator('#ct-changed').fill('{"a":1');
    await expect(page.locator('#ct-note')).toContainText('Compared line by line');
    await page.locator('#ct-changed').fill('{"a":1}');
    await expect(page.locator('#ct-note')).toContainText('Both are JSON');
    await expect(page.locator('#ct-result')).toContainText('No differences');
    await expect(page.locator('#ct-copy')).toBeDisabled();
    await page.locator('#ct-original-clear').click();
    await expect(page.locator('#ct-original')).toHaveValue('');
    await expect(page.locator('#ct-note')).toContainText('Paste the other text');
    await page.locator('#ct-original').fill('x'.repeat(1048577));
    await page.locator('#ct-changed').fill('y');
    await expect(page.locator('#ct-result')).toContainText('up to 1 MiB');
  });

  test('has Text, Files & folders and Images tabs; Files & folders keeps the folder and file choosers', async ({ page }) => {
    await open(page, 'folder_compare');
    await expect(page.locator('#file-tools [role="tab"]')).toHaveText(['Text', 'Files & folders', 'Images']);
    await page.locator('#ft-compare-tab-files').click();
    await expect(page.locator('#ft-choose-a')).toBeVisible();
    await expect(page.locator('#ft-compare-tab-files')).toHaveAttribute('aria-selected', 'true');
    expect(await counted(page, '#file-tools')).toEqual([]);
    await page.locator('#ft-compare-tab-text').click();
    await expect(page.locator('#ct-original')).toBeVisible();
    await page.locator('#ft-compare-tab-images').click();
    await expect(page.locator('#tab-image-tools')).toBeVisible();
  });
});

test.describe('Developer utilities', () => {
  test('Timestamp: any format in, every format out, time zones added and remembered', async ({ page }) => {
    await open(page, 'timestamp_converter');
    await expect(page.locator('#devlive-dev-timestamp-panel [role="tab"]')).toHaveText(['JSON & YAML', 'Base64', 'URL', 'JWT', 'Hash', 'Timestamp', 'Text', 'Lines', 'Find', 'Markdown', 'UUID']);
    await expect(page.locator('[data-dev-view="timestamp"]')).toHaveAttribute('aria-selected', 'true');
    await page.locator('#devlive-timestamp-input').fill('1733307200');
    await expect(page.locator('#devlive-timestamp-unit')).toHaveText('· seconds');
    await expect(page.locator('#devlive-timestamp-rows')).toContainText('2024-12-04T10:13:20Z');
    await expect(page.locator('#devlive-timestamp-rows')).toContainText('1733307200000');
    await expect(page.locator('#devlive-timestamp-rows')).toContainText('Relative');
    expect(await counted(page, '#devlive-dev-timestamp-panel')).toEqual(['Copy UTC']);
    await page.locator('#devlive-timestamp-input').fill('1733307200000');
    await expect(page.locator('#devlive-timestamp-unit')).toHaveText('· milliseconds');
    await expect(page.locator('#devlive-timestamp-rows')).toContainText('2024-12-04T10:13:20Z');
    await page.locator('#devlive-timestamp-input').fill('1733307200000000');
    await expect(page.locator('#devlive-timestamp-unit')).toHaveText('· microseconds');
    await page.locator('#devlive-timestamp-input').fill('2024-12-04T09:30:00Z');
    await expect(page.locator('#devlive-timestamp-unit')).toHaveText('· date');
    await expect(page.locator('#devlive-timestamp-rows')).toContainText('2024-12-04T09:30:00Z');

    await page.locator('#devlive-timestamp-add').click();
    await page.locator('#devlive-timestamp-zone').fill('america/new_york');
    await page.locator('#devlive-timestamp-zone').press('Enter');
    await expect(page.locator('#devlive-timestamp-rows')).toContainText('New York');
    await expect(page.locator('#devlive-timestamp-rows')).toContainText('04:30');
    await shot(page, 'timestamp');
    await page.reload();
    await waitForAppReady(page);
    await open(page, 'timestamp_converter');
    await page.locator('#devlive-timestamp-input').fill('1733307200');
    await expect(page.locator('#devlive-timestamp-rows')).toContainText('New York');
    await page.getByRole('button', { name: 'Remove America/New_York' }).click();
    await expect(page.locator('#devlive-timestamp-rows')).not.toContainText('New York');
    expect(await page.evaluate(() => localStorage.getItem('officekit.timestamp.zones.v1'))).toBe('[]');
  });

  test('Timestamp: rows that update during a click do not swallow it, and Copy copies the new value', async ({ page }) => {
    await page.evaluate(() => localStorage.setItem('officekit.timestamp.zones.v1', '["America/New_York"]'));
    let release; const held = new Promise(resolve => { release = resolve; });
    await page.route('**/api/developer/time-zones', async route => { await held; await route.fallback(); });
    await page.reload();
    await waitForAppReady(page);
    await open(page, 'timestamp_converter');
    await page.locator('#devlive-timestamp-input').fill('1733307200');
    const remove = page.getByRole('button', { name: 'Remove America/New_York' });
    await remove.hover();
    await page.mouse.down();
    release();
    await expect.poll(() => page.locator('#devlive-timestamp-zones option').count()).toBeGreaterThan(100);
    await page.locator('#devlive-timestamp-input').fill('1733307260');
    await expect(page.locator('#devlive-timestamp-rows')).toContainText('2024-12-04T10:14:20Z');
    await page.mouse.up();
    await expect(page.locator('#devlive-timestamp-rows')).not.toContainText('New York');
    await page.locator('#devlive-timestamp-input').fill('1733307200');
    await expect(page.locator('#devlive-timestamp-rows')).toContainText('1733307200000');
    await page.evaluate(() => { window.__copied = []; window.officekitCopyResultText = async text => { window.__copied.push(text); }; });
    await page.getByRole('button', { name: 'Copy Milliseconds' }).click();
    await expect.poll(() => copied(page)).toEqual(['1733307200000']);
  });

  test('Timestamp: bad input is explained, zone names are checked and at most eight zones are kept', async ({ page }) => {
    await open(page, 'timestamp_converter');
    await page.locator('#devlive-timestamp-input').fill('next tuesday');
    await expect(page.locator('#devlive-timestamp-error')).toContainText('not a time OfficeKit can read');
    await expect(page.locator('#devlive-timestamp-card')).toBeHidden();
    await page.locator('#devlive-timestamp-input').fill('2026-12-04 15:00');
    await expect(page.locator('#devlive-timestamp-unit')).toHaveText('· your time');
    await expect(page.locator('#devlive-timestamp-rows')).toContainText('Your time');
    await page.locator('#devlive-timestamp-add').click();
    await page.locator('#devlive-timestamp-zone').fill('Mars/Olympus');
    await page.locator('#devlive-timestamp-zone').press('Enter');
    await expect(page.locator('#devlive-timestamp-status')).toContainText('is not a time zone name');
    const zones = ['Asia/Tokyo', 'Europe/London', 'America/New_York', 'Europe/Paris', 'Australia/Sydney', 'Asia/Singapore', 'America/Chicago', 'Europe/Berlin'];
    for (const zone of zones) {
      if (await page.locator('#devlive-timestamp-zone').isHidden()) await page.locator('#devlive-timestamp-add').click();
      await page.locator('#devlive-timestamp-zone').fill(zone);
      await page.locator('#devlive-timestamp-zone').press('Enter');
    }
    await expect(page.locator('#devlive-timestamp-rows tr')).toHaveCount(2 + zones.length + 2);
    await expect(page.locator('#devlive-timestamp-add')).toBeHidden();
    expect(JSON.parse(await page.evaluate(() => localStorage.getItem('officekit.timestamp.zones.v1')))).toEqual(zones);
  });

  test('UUID: v4, v7 and v5, count, case, downloads over 20 and a fresh batch on Cmd+R', async ({ page }) => {
    await open(page, 'uuid_generator');
    await expect(page.locator('[data-dev-view="uuid"]')).toHaveAttribute('aria-selected', 'true');
    await expect(page.locator('#devlive-uuid-copy')).toHaveText('Copy 5 UUIDs');
    const v4 = (await page.locator('#devlive-uuid-list').textContent()).split('\n');
    expect(v4).toHaveLength(5);
    for (const id of v4) expect(id).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
    expect(await counted(page, '#devlive-dev-uuid-panel')).toEqual(['Copy 5 UUIDs']);
    await expect(page.locator('#devlive-uuid-downloads')).toBeHidden();
    await page.keyboard.press('Meta+r');
    await expect.poll(async () => (await page.locator('#devlive-uuid-list').textContent()) !== v4.join('\n')).toBe(true);
    await page.locator('[data-version="7"]').click();
    await expect.poll(async () => (await page.locator('#devlive-uuid-list').textContent()).split('\n')[0][14]).toBe('7');
    await page.locator('#devlive-uuid-case').selectOption('upper');
    await expect.poll(async () => /^[0-9A-F-]+$/.test((await page.locator('#devlive-uuid-list').textContent()).split('\n')[0])).toBe(true);
    await page.locator('#devlive-uuid-count').selectOption('100');
    await expect(page.locator('#devlive-uuid-copy')).toHaveText('Copy 100 UUIDs');
    await expect(page.locator('#devlive-uuid-downloads')).toBeVisible();
    await page.locator('#devlive-uuid-txt').click();
    await expect.poll(() => page.evaluate(() => window.__saved.map(item => item.name))).toEqual(['uuids.txt']);
    expect((await page.evaluate(() => window.__saved[0].text)).trim().split('\n')).toHaveLength(100);
    await page.locator('#devlive-uuid-csv').click();
    await expect.poll(() => page.evaluate(() => window.__saved[1]?.text.split('\n')[0])).toBe('uuid');
    await page.locator('#devlive-uuid-count').selectOption('1000');
    await expect(page.locator('#devlive-uuid-copy')).toHaveText('Copy 1,000 UUIDs');
    await page.locator('[data-version="5"]').click();
    await expect(page.locator('#devlive-uuid-error')).toContainText('Type a name');
    await expect(page.locator('#devlive-uuid-count-wrap')).toBeHidden();
    await page.locator('#devlive-uuid-case').selectOption('lower');
    await page.locator('#devlive-uuid-name').fill('python.org');
    await expect(page.locator('#devlive-uuid-list')).toHaveText('886313e1-3b8a-5372-9b90-0c9aee199e5d');
    await expect(page.locator('#devlive-uuid-copy')).toHaveText('Copy UUID');
    await shot(page, 'uuid');
    await page.locator('#devlive-uuid-copy').click();
    expect(await copied(page)).toEqual(['886313e1-3b8a-5372-9b90-0c9aee199e5d\n']);
  });

  test('Text: counts and every case style at once, with a language setting', async ({ page }) => {
    await open(page, 'text_case');
    await expect(page.locator('[data-dev-view="text"]')).toHaveAttribute('aria-selected', 'true');
    await expect(page.locator('#devlive-text-copy')).toBeDisabled();
    await page.locator('#devlive-text-input').fill('Hello brave world\nSecond Iline');
    await expect(page.locator('#devlive-text-count-rows')).toContainText('Words');
    const counts = Object.fromEntries((await page.locator('#devlive-text-count-rows tr').allTextContents()).map(text => { const m = /^([A-Za-z0-9 -]+?)([0-9,]+)$/.exec(text.trim()); return [m[1].trim(), m[2]]; }));
    expect(counts.Words).toBe('5');
    expect(counts.Lines).toBe('2');
    expect(counts.Characters).toBe('30');
    await expect(page.locator('#devlive-text-case-rows tr')).toHaveCount(9);
    await expect(page.locator('#devlive-text-case-rows')).toContainText('hello_brave_world');
    await expect(page.locator('#devlive-text-case-rows')).toContainText('HelloBraveWorld');
    expect(await counted(page, '#devlive-dev-text-panel')).toEqual(['Copy counts']);
    await page.getByRole('button', { name: 'Copy snake_case' }).click();
    expect((await copied(page)).at(-1)).toContain('hello_brave_world');
    await page.locator('#devlive-dev-text-panel .ok-devlive-about summary').click();
    await page.locator('#devlive-text-locale').selectOption('tr');
    await expect(page.locator('#devlive-text-case-rows tr').first()).toContainText('second ıline');
    await shot(page, 'text');
    await page.locator('#devlive-text-copy').click();
    expect((await copied(page)).at(-1)).toContain('Words: 5');
  });

  test('the strip moves between views and the old operations page keeps Base64 and Hash', async ({ page }) => {
    await open(page, 'developer_utilities');
    await expect(page.locator('[data-dev-view="json"]')).toHaveAttribute('aria-selected', 'true');
    await page.locator('[data-dev-view="jwt"]').click();
    await expect(page.locator('#devlive-jwt-inspector-panel')).toBeVisible();
    await expect(page.locator('#devlive-jwt-inspector-panel [data-dev-view="jwt"]')).toHaveAttribute('aria-selected', 'true');
    await page.locator('#devlive-jwt-inspector-panel [data-dev-view="uuid"]').click();
    await expect(page.locator('#devlive-dev-uuid-panel')).toBeVisible();
    await expect(page.locator('#devlive-jwt-inspector-panel')).toBeHidden();
    await page.locator('#devlive-dev-uuid-panel [data-dev-view="hash"]').click();
    await expect(page.locator('#developer-tools-panel')).toBeVisible();
    await expect(page.locator('#developer-tools-operation')).toHaveValue('hashes');
    await expect(page.locator('#developer-tools-panel [data-dev-view="hash"]')).toHaveAttribute('aria-selected', 'true');
    await expect(page.locator('#developer-tools-operation option[value="text_metrics"], #developer-tools-operation option[value="timestamp_convert"]')).toHaveCount(0);
    await page.locator('#developer-tools-panel [data-dev-view="base64"]').click();
    await expect(page.locator('#developer-tools-operation')).toHaveValue('base64_encode');
    await page.locator('#developer-tools-panel [data-dev-view="text"]').click();
    await expect(page.locator('#devlive-dev-text-panel')).toBeVisible();
    await expect(page.locator('#developer-tools-panel')).toBeHidden();
  });
});

test.describe('QR code', () => {
  test('five kinds, live code, two buttons, Copy image and Save PNG or SVG', async ({ page }) => {
    await open(page, 'qr_generator');
    await expect(page.locator('#qr-title')).toHaveText('QR code');
    await expect(page.locator('#qr-kinds button')).toHaveText(['Link', 'Wi-Fi', 'Text', 'Contact', 'Email']);
    expect(await counted(page, '#qr-panel')).toEqual(['Save PNG or SVG…', 'Copy image']);
    await expect(page.locator('#qr-save')).toBeDisabled();
    await page.locator('#qr-url').fill('https://officekit.app');
    await expect(page.locator('#qr-image')).toBeVisible();
    await expect(page.locator('#qr-save')).toBeEnabled();
    await shot(page, 'qr-link');
    await page.locator('#qr-save').click();
    await expect.poll(() => page.evaluate(() => window.__saved.map(item => `${item.name}:${item.type}`))).toEqual(['qr-code.png:image/png']);
    await page.locator('#qr-save-as').selectOption('svg');
    await page.locator('#qr-colour').selectOption('navy');
    await page.locator('#qr-save').click();
    await expect.poll(() => page.evaluate(() => window.__saved[1]?.name)).toBe('qr-code.svg');
    expect(await page.evaluate(() => window.__saved[1].text)).toContain('fill="#1e3a8a"');
    await page.evaluate(() => {
      window.__clip = [];
      Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { write: async items => { window.__clip.push(Object.keys(items[0].items || { 'image/png': 1 })); } } });
      window.ClipboardItem = class { constructor(items) { this.items = items; } };
    });
    await page.locator('#qr-copy').click();
    await expect(page.locator('#qr-status')).toContainText('Image copied');
    expect(await page.evaluate(() => window.__clip)).toEqual([['image/png']]);
  });

  test('Wi-Fi, Text, Contact and Email show only their fields and encode correctly', async ({ page }) => {
    await open(page, 'qr_generator');
    await page.locator('[data-kind="wifi"]').click();
    await expect(page.locator('#qr-ssid')).toBeVisible();
    await expect(page.locator('#qr-url')).toHaveCount(0);
    await expect(page.locator('#qr-use-network')).toHaveCount(0);
    await page.locator('#qr-ssid').fill('Studio;5G');
    await expect(page.locator('#qr-image')).toBeHidden();
    await page.locator('#qr-password').fill('p:ss"word');
    await expect(page.locator('#qr-image')).toBeVisible();
    await shot(page, 'qr-wifi');
    const encoded = await page.evaluate(() => ({
      wifi: OfficeKitQr.payload('wifi', { ssid: 'Studio;5G', password: 'p:ss"word' }, 'WPA'),
      open: OfficeKitQr.payload('wifi', { ssid: 'Cafe' }, 'nopass'),
      noPassword: OfficeKitQr.payload('wifi', { ssid: 'Cafe' }, 'WPA'),
      text: OfficeKitQr.payload('text', { text: 'hello\n' }),
      contact: OfficeKitQr.payload('contact', { name: 'Ada Lovelace', phone: '+44 20 7946 0000', email: 'ada@example.com', company: 'Analytical, Ltd' }),
      email: OfficeKitQr.payload('email', { to: 'a@b.co', subject: 'Hi there', body: 'x&y' }),
      emailOnly: OfficeKitQr.payload('email', { to: 'a@b.co' }),
      link: OfficeKitQr.payload('link', { url: ' https://x.y ' }),
    }));
    expect(encoded.wifi).toBe('WIFI:T:WPA;S:Studio\\;5G;P:p\\:ss\\"word;;');
    expect(encoded.open).toBe('WIFI:T:nopass;S:Cafe;;');
    expect(encoded.noPassword).toBe('');
    expect(encoded.text).toBe('hello');
    expect(encoded.contact).toBe('BEGIN:VCARD\nVERSION:3.0\nN:Lovelace;Ada;;;\nFN:Ada Lovelace\nORG:Analytical\\, Ltd\nTEL;TYPE=CELL:+44 20 7946 0000\nEMAIL:ada@example.com\nEND:VCARD');
    expect(encoded.email).toBe('mailto:a@b.co?subject=Hi%20there&body=x%26y');
    expect(encoded.emailOnly).toBe('mailto:a@b.co');
    expect(encoded.link).toBe('https://x.y');
    await page.locator('[data-kind="contact"]').click();
    await expect(page.locator('#qr-name, #qr-phone, #qr-email, #qr-company')).toHaveCount(4);
    await page.locator('#qr-name').fill('Ada Lovelace');
    await expect(page.locator('#qr-image')).toBeVisible();
    await page.locator('[data-kind="email"]').click();
    await expect(page.locator('#qr-to')).toBeVisible();
    await page.locator('[data-kind="text"]').click();
    await expect(page.locator('#qr-text')).toBeVisible();
    expect(await counted(page, '#qr-panel')).toEqual(['Save PNG or SVG…', 'Copy image']);
  });

  test('"Use this Mac\'s network" appears only when the Wi-Fi name can be read, and a logo raises error correction', async ({ page }) => {
    await page.evaluate(() => { window.__TAURI__ = { event: { listen: async () => () => {} }, core: { invoke: async command => (command === 'current_wifi_name' ? 'Studio-5G' : null) } }; });
    await open(page, 'qr_generator');
    await page.locator('[data-kind="wifi"]').click();
    await expect(page.locator('#qr-use-network')).toBeVisible();
    await page.locator('#qr-use-network').click();
    await expect(page.locator('#qr-ssid')).toHaveValue('Studio-5G');
    await expect(page.locator('#qr-password')).toBeFocused();
    await page.locator('#qr-password').fill('secret99');
    await expect(page.locator('#qr-image')).toBeVisible();
    const bodies = [];
    page.on('request', request => { if (request.url().endsWith('/api/developer/qr-codes')) bodies.push(JSON.parse(request.postData())); });
    const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64');
    await page.locator('#qr-logo-input').setInputFiles({ name: 'logo.png', mimeType: 'image/png', buffer: png });
    await expect(page.locator('#qr-logo')).toHaveText('Remove logo');
    await expect.poll(() => bodies.at(-1)?.error_correction).toBe('H');
    await page.locator('#qr-logo').click();
    await expect(page.locator('#qr-logo')).toHaveText('Add a logo…');
    await expect.poll(() => bodies.at(-1)?.error_correction).toBe('M');
    // Reopening starts blank: the password and the network name do not carry over.
    await open(page, 'qr_generator');
    await page.locator('[data-kind="wifi"]').click();
    await expect(page.locator('#qr-password')).toHaveValue('');
  });
});

test.describe('Developer & network category and old names', () => {
  test('lists the developer tools; Compare is also under Files; QR code is under Images', async ({ page }) => {
    await page.evaluate(() => switchTab('tools'));
    await expect(page.locator('#tool-gallery-status')).toHaveText(/^\d+ tools$/);
    const browse = category => page.evaluate(name => officekitBrowsableTools(allToolsCache).filter(tool => officekitToolCategories(tool).includes(name)).map(tool => tool.name).sort(), category);
    expect(await browse('Developer & network')).toEqual(['Clipboard & Snippets Studio', 'Compare', 'Developer utilities', 'Find, replace & extract', 'Global Launcher', 'Markdown editor', 'Network diagnostics', 'Sort & clean lines', 'Spreadsheet & Data Converter']);
    expect(await browse('File Utilities')).toContain('Compare');
    expect(await browse('Images')).toContain('QR code');
    expect(await browse('Images')).toHaveLength(5);
    await page.evaluate(() => selectCategoryPill('Developer & network'));
    await expect(page.locator('#tool-gallery-results article')).toHaveCount(9);
    await shot(page, 'category');
  });

  test('every old ID still opens the right tool, tab or view', async ({ page }) => {
    const cases = [
      ['json_compare', () => expect(page.locator('#ct-original')).toBeVisible()],
      ['text_diff', () => expect(page.locator('#ct-original')).toBeVisible()],
      ['timestamp_converter', () => expect(page.locator('#devlive-dev-timestamp-panel')).toBeVisible()],
      ['uuid_generator', () => expect(page.locator('#devlive-dev-uuid-panel')).toBeVisible()],
      ['text_metrics', () => expect(page.locator('#devlive-dev-text-panel')).toBeVisible()],
      ['text_case', () => expect(page.locator('#devlive-dev-text-panel')).toBeVisible()],
      ['qr_generator', () => expect(page.locator('#qr-panel')).toBeVisible()],
      ['devtools_format', () => expect(page.locator('#devlive-json-formatter-panel')).toBeVisible()],
      ['network_dns', () => expect(page.locator('#tab-network')).toBeVisible()],
    ];
    for (const [id, check] of cases) {
      expect(await page.evaluate(toolId => selectSearchTool(toolId), id), id).toBe(true);
      await check();
    }
  });

  test('favourites and recents that use an old ID read as the merged tool', async ({ page }) => {
    await page.evaluate(() => localStorage.setItem('officekit.records.v1', JSON.stringify({
      version: 1, favorites: ['json_compare', 'text_diff', 'qr_generator', 'uuid_generator', 'network_ping'],
      recents: [{ id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', toolId: 'text_case', usedAt: '2026-12-04T10:00:00.000Z' }, { id: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb', toolId: 'text_metrics', usedAt: '2026-12-04T09:00:00.000Z' }], savedResults: [],
    })));
    await page.reload();
    await waitForAppReady(page);
    const state = await page.evaluate(() => { const { state: read } = officekitRecordStore.read(); return { favorites: read.favorites, recents: read.recents.map(item => item.toolId) }; });
    expect(state.favorites).toEqual(['folder_compare', 'qr_generator', 'developer_utilities', 'network_diagnostics']);
    expect(state.recents).toEqual(['developer_utilities']);
  });
});
