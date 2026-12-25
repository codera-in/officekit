import { createHash } from 'node:crypto';
import { expect, test } from '@playwright/test';
import { buttonCount } from './catalogue-real.mjs';
import { calls, copied, last, open, saved, startReal } from './developer-parity.mjs';

// What 1.0.190's developer browser tests asserted (legacy/ui-tests/developer-live, developer-data, converters and the
// "release candidate" cases of calculator-flow), against the new window and the real local API. The ledger is
// docs/parity/test-migration/browser-calculators-data-files.md.
const b64 = value => Buffer.from(JSON.stringify(value)).toString('base64url');

test('JSON & YAML: an error names its line and is fixed in one press; Minify, To YAML, ⌘↩ and Download hold the result', async ({ page }) => {
  const { problems } = await startReal(page);
  await open(page, 'devtools_format');
  const input = page.locator('#dvj-in'), output = page.locator('#dvj-out');
  // Input and output are side by side.
  const [a, b] = [await input.boundingBox(), await output.boundingBox()];
  expect(b.x).toBeGreaterThan(a.x + a.width - 1);

  await input.fill('{\n  "name": "OfficeKit",\n  "tags": ["a", "b",],\n  "count": 2\n}');
  await expect(page.locator('#dvj-err')).toContainText('Line 3, column 20: trailing comma');
  await expect(page.locator('#dvj-badge')).toHaveText('✕ Not valid JSON');
  await expect(page.locator('#b-act')).toBeDisabled();
  await expect(page.locator('#b-dl')).toBeDisabled();
  await page.locator('[data-dvj="fix"][data-k="trailing_comma"]').click();
  await expect(page.locator('#dvj-badge')).toHaveText('Valid JSON');
  await expect(output).toContainText('"count": 2');
  await expect(output.locator('.dv-k').first()).toHaveText('"name"');

  await page.locator('[data-dvj-view="Minify"]').click();
  await expect(output).toHaveText('{"name":"OfficeKit","tags":["a","b"],"count":2}');
  await page.keyboard.press('Meta+Enter');
  await expect.poll(() => copied(page)).toEqual(['{"name":"OfficeKit","tags":["a","b"],"count":2}']);
  await page.locator('[data-dvj-view="To YAML"]').click();
  await expect(output).toContainText('name: OfficeKit');
  await expect(page.locator('#b-dl')).toHaveText('Download .yaml');
  expect(await buttonCount(page)).toBe(2);

  // The download is the data exactly, leading zeros and all.
  await page.locator('[data-dvj-view="Pretty"]').click();
  await input.fill('{"id":"001","count":2}');
  await expect(output).toContainText('"001"');
  await page.locator('#b-dl').click();
  await expect.poll(async () => (await saved(page)).map(s => s.name)).toEqual(['formatted.json']);
  expect(JSON.parse((await saved(page))[0].text)).toEqual({ id: '001', count: 2 });

  // YAML in is noticed and turned into JSON; a repeated key and broken YAML are refused; an empty box resets.
  await input.fill('name: Ada\nskills:\n  - maths\n');
  await expect(page.locator('#dvj-det')).toContainText('YAML detected');
  await expect(output).toContainText('"skills": [');
  await input.fill('{"id":1,"id":2}');
  await expect(page.locator('#dvj-err')).toContainText('key "id" appears twice');
  await expect(page.locator('#b-dl')).toBeDisabled();
  await input.fill('a: [1, 2\nb: }');
  await expect(page.locator('#dvj-badge')).toHaveText('✕ Not valid');
  await expect(page.locator('#dvj-err')).toContainText('Not valid JSON or YAML');
  await input.fill('');
  await expect(page.locator('#dvj-err')).toBeEmpty();
  await expect(page.locator('#b-act')).toBeDisabled();
  expect(problems).toEqual([]);
});

test('JSON & YAML in the dark theme: a key is not drawn in the color of its background', async ({ page }) => {
  await startReal(page, { storage: { 'officekit.theme': 'dark' } });
  await page.evaluate(() => { document.documentElement.dataset.theme = 'dark'; });
  await open(page, 'devtools_format');
  await page.locator('#dvj-in').fill('{"name":"OfficeKit","n":1,"ok":true}');
  await expect(page.locator('#dvj-badge')).toHaveText('Valid JSON');
  const colors = await page.locator('#dvj-out .dv-k').first().evaluate(node => [getComputedStyle(node).color, getComputedStyle(node.closest('#dvj-out')).backgroundColor]);
  expect(colors[0]).not.toBe(colors[1]);
});

test('URL: either side fills the other, a whole URL keeps its structure, the parts are listed, and a bad escape is named', async ({ page }) => {
  await startReal(page);
  await open(page, 'url_codec');
  const plain = page.locator('#dvu-plain'), enc = page.locator('#dvu-enc');
  await expect(page.locator('#b-act')).toHaveText(/^Copy encoded/);
  expect(await buttonCount(page)).toBe(1);
  await plain.fill('https://shop.example.com/search?q=red shoes&size=42');
  await expect(enc).toHaveValue('https%3A%2F%2Fshop.example.com%2Fsearch%3Fq%3Dred%20shoes%26size%3D42');
  await expect(page.locator('#dvu-parts')).toContainText('red shoes');
  await page.locator('[data-dvu-mode="Whole URL"]').click();
  await expect(enc).toHaveValue('https://shop.example.com/search?q=red%20shoes&size=42');
  await page.locator('#b-act').click();
  await expect.poll(() => copied(page)).toEqual(['https://shop.example.com/search?q=red%20shoes&size=42']);

  await page.locator('[data-dvu-mode="Component"]').click();
  const text = 'café / தமிழ் & +';
  await plain.fill(text);
  await expect(enc).toHaveValue(encodeURIComponent(text));
  await plain.fill('');
  await enc.fill(encodeURIComponent(text));
  await expect(plain).toHaveValue(text);
  await expect(page.locator('#b-act')).toHaveText(/^Copy plain text/);
  await enc.fill('%GG');
  await expect(page.locator('#dvu-err')).toContainText('"%GG" at character 1 is not a valid escape');
  await expect(page.locator('#b-act')).toBeDisabled();
});

test('JWT: when it expires, a key that does not match, and nothing of the token kept or left behind', async ({ page }) => {
  const { posts } = await startReal(page);
  await open(page, 'jwt_inspector');
  await expect(page.locator('#b-act')).toHaveText(/^Copy payload/);
  expect(await buttonCount(page)).toBe(1);
  const exp = Math.floor(Date.now() / 1000) + 2 * 3600;
  const token = `${b64({ alg: 'HS256', typ: 'JWT' })}.${b64({ sub: 'test-subject-9281', exp })}.c2ln`;
  await page.locator('#dvw-in').fill(`Bearer ${token}`);
  const out = page.locator('#dvw-out');
  await expect(out.locator('.dv-time')).toContainText('Valid until');
  await expect(out.locator('.dv-time')).toContainText(/in (1 h 59 min|2 h)/);
  await expect(out.locator('.dv-tok .p')).toBeVisible();
  await expect(out).toContainText('test-subject-9281');
  await expect(out.locator('.dv-sigline')).toContainText('Signature not checked.');
  await page.locator('#b-act').click();
  await expect.poll(async () => (await copied(page)).map(t => JSON.parse(t))).toEqual([{ sub: 'test-subject-9281', exp }]);
  const stored = await page.evaluate(() => JSON.stringify(localStorage));
  expect(stored).not.toContain(token);
  expect(stored).not.toContain('test-subject-9281');

  await page.locator('#dvw-in').fill(`${b64({ alg: 'HS256' })}.${b64({ exp: 1000 })}.c2ln`);
  await expect(out.locator('.dv-time')).toContainText('Expired');
  await page.locator('[data-dvw="check"]').click();
  await page.locator('#dvw-key').fill('wrong-secret');
  await expect(out.locator('.dv-sigline')).toHaveText("Signature doesn't match this key.");

  // Leaving the page clears the token.
  await open(page, 'loan_emi');
  await open(page, 'jwt_inspector');
  await expect(page.locator('#dvw-in')).toHaveValue('');
  expect(posts.filter(p => /devtools|crypto|developer/.test(p.path))).toEqual([]);
});

test('Hash: the SHA-256 is the one Node works out for the same Unicode text, and Clear empties both', async ({ page }) => {
  const { posts } = await startReal(page);
  await open(page, 'crypto_hashes');
  await expect(page.locator('#dvb-op')).toHaveValue('Calculate hashes');
  const text = 'OfficeKit\nதமிழ்';
  await page.locator('#dvb-in').fill(text);
  await expect(page.locator('#dvb-res')).toContainText(createHash('sha256').update(text).digest('hex'));
  expect(last(posts, '/api/crypto/hashes')).toEqual({ text });
  await page.locator('[data-dvb="clear"]').click();
  await expect(page.locator('#dvb-in')).toHaveValue('');
  await expect(page.locator('#dvb-res')).not.toContainText(/[0-9a-f]{32}/);
  await expect(page.locator('#b-act')).toBeDisabled();
});

test('Password generator: the real API\'s password and passphrase follow the settings and are never stored', async ({ page }) => {
  const { posts } = await startReal(page);
  await open(page, 'password_generator');
  const out = page.locator('#v-tool .pw');
  await expect(out).toHaveText(/^\S{20}$/);
  await page.locator('#v-tool input[type=number][data-pf="length"]').fill('24');
  await page.locator('#v-tool input[type=number][data-pf="length"]').blur();
  await page.locator('#v-tool [data-sym]').click();
  await expect(out).toHaveText(/^[A-Za-z0-9]{24}$/);
  const password = await out.textContent();
  expect(password).toMatch(/[a-z]/); expect(password).toMatch(/[A-Z]/); expect(password).toMatch(/[0-9]/);
  expect(await page.evaluate(() => JSON.stringify(localStorage))).not.toContain(password);
  expect(posts.filter(p => p.path === '/api/crypto/password').pop().search).toBe('?length=24&include_symbols=false');

  await page.locator('#v-tool [data-pt="Passphrase"]').click();
  await page.locator('#v-tool [data-pf="words"]').selectOption({ label: '6 words' });
  await page.locator('#v-tool [data-pf="separator"]').selectOption('Underscore');
  await expect.poll(() => last(posts, '/api/crypto/passphrase')).toEqual({ word_count: 6, separator: '_' });
  await expect(out).toHaveText(/^[a-z]+(?:-[a-z]+)?(?:_[a-z]+(?:-[a-z]+)?){5}$/);
  const phrase = await out.textContent();
  expect(await page.evaluate(() => JSON.stringify(localStorage))).not.toContain(phrase);
  expect(await buttonCount(page)).toBeLessThanOrEqual(3);
});

const ORIGINAL = '{\n "name": "officekit",\n "version": "1.0.151", "port": 8765,\n "beta": true, "tags": ["mac", "local"]\n}';
const CHANGED = '{\n "port": 8765,\n "version": "1.0.152", "name": "officekit",\n "tags": ["mac", "local",\n "fast"] }';

test('Compare › Text: two JSON texts are compared by structure, listed by path and copied as a patch or as Markdown', async ({ page }) => {
  const { problems } = await startReal(page);
  await open(page, 'text_diff');
  await expect(page.locator('#v-tool [role="tab"]')).toHaveText(['Text', 'Files & folders', 'Images']);
  await expect(page.locator('#v-tool [data-ct-tab="Text"]')).toHaveAttribute('aria-selected', 'true');
  await expect(page.locator('#b-act')).toHaveText(/^Copy changes/);
  await expect(page.locator('#b-act')).toBeDisabled();
  expect(await buttonCount(page)).toBe(1);
  await page.locator('#ct-a').fill(ORIGINAL);
  await page.locator('#ct-b').fill(CHANGED);
  const out = page.locator('#ct-out');
  await expect(out).toContainText('Both are JSON · compared by structure, key order ignored');
  await expect(page.locator('[data-ct-view="Changes"]')).toHaveText('Changes 3');
  expect((await out.locator('tbody tr').allTextContents()).map(t => t.replace(/\s+/g, ' ').trim())).toEqual(['/betaremoved', '/tags/2added "fast"', '/version"1.0.151" → "1.0.152"']);
  await expect(out).toContainText('Key order can differ without counting as a change.');
  await page.locator('#b-act').click();
  await expect.poll(() => copied(page)).toEqual(['/beta: removed\n/tags/2: added "fast"\n/version: "1.0.151" → "1.0.152"\n']);
  await page.locator('[data-dvsel="copyAs"]').selectOption('Markdown');
  await page.locator('#b-act').click();
  await expect.poll(async () => (await copied(page))[1]).toContain('| Where | Change |');
  expect((await copied(page))[1]).toContain('| /version |');
  await page.locator('[data-ct-view="Side by side"]').click();
  await expect(out).toContainText('"version"');
  expect(problems).toEqual([]);
});

test('Compare › Text: plain text is a line diff with a patch; one side not JSON falls back; equal texts say so; Clear empties a side', async ({ page }) => {
  await startReal(page);
  await open(page, 'text_diff');
  const out = page.locator('#ct-out');
  await page.locator('#ct-a').fill('one\ntwo\nthree');
  await page.locator('#ct-b').fill('one\n2\nthree\nfour');
  await expect(out).toContainText('Compared line by line');
  await expect(out).toContainText('1 changed · 1 added');
  await page.locator('[data-ct-view="As plain text"]').click();
  await expect(out.locator('pre')).toContainText('-two');
  await page.locator('#b-act').click();
  await expect.poll(async () => (await copied(page))[0]).toContain('+four');
  await page.locator('[data-dvsel="copyAs"]').selectOption('Markdown');
  await page.locator('#b-act').click();
  await expect.poll(async () => (await copied(page))[1]).toMatch(/^```diff\n/);

  await page.locator('#ct-a').fill('{"a":1}');
  await page.locator('#ct-b').fill('{"a":1');
  await expect(out).toContainText('Compared line by line');
  await page.locator('#ct-b').fill('{"a":1}');
  await expect(out).toContainText('Both are JSON');
  await expect(out).toContainText('No differences');
  await expect(page.locator('#b-act')).toBeDisabled();
  await page.locator('[data-ct-clear="a"]').click();
  await expect(page.locator('#ct-a')).toHaveValue('');
  await expect(out).toContainText('Paste the other text');
});

test('Compare has Text, Files & folders and Images; Files & folders keeps a chooser for each side', async ({ page }) => {
  await startReal(page);
  await open(page, 'folder_compare');
  const tab = name => page.locator('#v-tool [role="tab"]', { hasText: name });
  await expect(page.locator('#v-tool [role="tab"]')).toHaveText(['Text', 'Files & folders', 'Images']);
  await expect(tab('Files & folders')).toHaveAttribute('aria-selected', 'true');
  await expect(page.locator('#v-tool .drop [data-mfpick="side0"]')).toBeVisible();
  await expect(page.locator('#v-tool .drop [data-mfpick="side1"]')).toBeVisible();
  // The choosers are in the work area; the bar holds nothing until there is something to act on.
  await expect(page.locator('#abar .btn:visible')).toHaveCount(0);
  expect(await buttonCount(page)).toBe(2);
  await tab('Text').click();
  await expect(page.locator('#ct-a')).toBeVisible();
  await tab('Images').click();
  await expect(page.locator('#ct-a')).toHaveCount(0);
  // Images is the image comparison tool's own page.
  await expect(page.locator('#v-tool')).toContainText(/image/i);
  await expect(page.locator('#v-tool [data-mfpick]')).toHaveCount(0);
});

test('Timestamp: seconds, milliseconds, microseconds or a date in; a time zone added is remembered and can be removed', async ({ page }) => {
  await startReal(page);
  await open(page, 'timestamp_converter');
  const box = page.locator('#dvt-in'), rows = page.locator('#dvt-out .dv-rows');
  await box.fill('1733307200');
  await expect(page.locator('#dvt-unit')).toHaveText('· seconds');
  await expect(rows).toContainText('2024-12-04T10:13:20Z');
  await expect(rows).toContainText('1733307200000');
  await expect(rows).toContainText('From now');
  await expect(page.locator('#b-act')).toHaveText(/^Copy UTC/);
  expect(await buttonCount(page)).toBe(1);
  await box.fill('1733307200000');
  await expect(page.locator('#dvt-unit')).toHaveText('· milliseconds');
  await expect(rows).toContainText('2024-12-04T10:13:20Z');
  await box.fill('1733307200000000');
  await expect(page.locator('#dvt-unit')).toHaveText('· microseconds');
  await box.fill('2024-12-04T09:30:00Z');
  await expect(page.locator('#dvt-unit')).toHaveText('· date');
  await expect(rows).toContainText('2024-12-04T09:30:00Z');

  await page.locator('[data-dvt="add"]').click();
  await page.locator('#dvt-zone').fill('america/new_york');
  await page.keyboard.press('Enter');
  await expect(rows).toContainText('New York');
  await expect(rows).toContainText('4:30');
  expect(JSON.parse(await page.evaluate(() => localStorage.getItem('officekit.timestamp.zones.v1')))).toEqual(['America/New_York']);
  await page.reload();
  await expect(page.locator('#v-start')).toBeVisible();
  await open(page, 'timestamp_converter');
  await page.locator('#dvt-in').fill('1733307200');
  await expect(rows).toContainText('New York');
  await page.locator('[data-dvt-rm="America/New_York"]').click();
  await expect(rows).not.toContainText('New York');
  expect(await page.evaluate(() => localStorage.getItem('officekit.timestamp.zones.v1'))).toBe('[]');
});

test('Timestamp: words that are not a time are explained, an unknown place is refused, and eight zones is the limit', async ({ page }) => {
  await startReal(page);
  await open(page, 'timestamp_converter');
  await page.locator('#dvt-in').fill('next tuesday');
  await expect(page.locator('#v-tool')).toContainText('not a time OfficeKit can read');
  await expect(page.locator('#dvt-out .dv-rows')).toHaveCount(0);
  await page.locator('#dvt-in').fill('2026-12-04 15:00');
  await expect(page.locator('#dvt-unit')).toHaveText('· your time');
  await expect(page.locator('#dvt-out .dv-rows')).toContainText('Your time');
  await page.locator('[data-dvt="add"]').click();
  await page.locator('#dvt-zone').fill('Mars/Olympus');
  await page.keyboard.press('Enter');
  await expect(page.locator('#v-tool')).toContainText('No place called “Mars/Olympus”');
  const zones = ['Asia/Tokyo', 'Europe/London', 'America/New_York', 'Europe/Paris', 'Australia/Sydney', 'Asia/Singapore', 'America/Chicago', 'Europe/Berlin'];
  for (const zone of zones) {
    if (!(await page.locator('#dvt-zone').count())) await page.locator('[data-dvt="add"]').click();
    await page.locator('#dvt-zone').fill(zone);
    await page.keyboard.press('Enter');
    await expect.poll(async () => JSON.parse(await page.evaluate(() => localStorage.getItem('officekit.timestamp.zones.v1') || '[]')).includes(zone)).toBe(true);
    await expect(page.locator('#dvt-zone')).toHaveCount(0); // the finder closes once the place is added
  }
  expect(JSON.parse(await page.evaluate(() => localStorage.getItem('officekit.timestamp.zones.v1')))).toEqual(zones);
  await expect(page.locator('[data-dvt-rm]')).toHaveCount(8);
  await expect(page.locator('[data-dvt="add"]')).toBeHidden();
});

test('UUID: five v4 on open, ⌘R makes new ones, v7, uppercase, 100 with downloads, and a v5 from a name', async ({ page }) => {
  await startReal(page);
  await open(page, 'uuid_generator');
  const list = page.locator('#dvq-out');
  await expect(page.locator('#b-act')).toHaveText(/^Copy 5 UUIDs/);
  await expect(list).toHaveText(/^([0-9a-f-]{36}\n){4}[0-9a-f-]{36}$/);
  const v4 = (await list.textContent()).split('\n');
  for (const id of v4) expect(id).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
  expect(await buttonCount(page)).toBe(1);
  await expect(page.locator('#dvq-dl')).toBeHidden();
  await page.keyboard.press('Meta+r');
  await expect.poll(async () => (await list.textContent()) !== v4.join('\n')).toBe(true);
  await page.locator('[data-dvu5="v7 time-ordered"]').click();
  await expect.poll(async () => (await list.textContent()).split('\n')[0][14]).toBe('7');
  await page.locator('[data-dvsel="letters"]').selectOption('UPPERCASE');
  await expect.poll(async () => /^[0-9A-F-]+$/.test((await list.textContent()).split('\n')[0])).toBe(true);
  await page.locator('[data-dvsel="count"]').selectOption('100');
  await expect(page.locator('#b-act')).toHaveText(/^Copy 100 UUIDs/);
  await expect(page.locator('#dvq-dl')).toBeVisible();
  await page.locator('[data-dvq="txt"]').click();
  await expect.poll(async () => (await saved(page)).map(s => s.name)).toEqual(['uuids.txt']);
  expect((await saved(page))[0].text.trim().split('\n')).toHaveLength(100);
  await page.locator('[data-dvq="csv"]').click();
  await expect.poll(async () => (await saved(page))[1]?.text.split('\n')[0].trim()).toBe('uuid');
  await page.locator('[data-dvsel="count"]').selectOption('1,000');
  await expect(page.locator('#b-act')).toHaveText(/^Copy 1,000 UUIDs/);
  await page.locator('[data-dvu5="v5 from a name"]').click();
  await expect(page.locator('#dvq-err')).toContainText('Type a name');
  await expect(page.locator('[data-dvsel="count"]')).toBeHidden();
  await page.locator('[data-dvsel="letters"]').selectOption('lowercase');
  await page.locator('#dvq-name').fill('python.org');
  await expect(list).toHaveText('886313e1-3b8a-5372-9b90-0c9aee199e5d');
  await expect(page.locator('#b-act')).toHaveText(/^Copy UUID/);
  await page.locator('#b-act').click();
  await expect.poll(() => copied(page)).toEqual(['886313e1-3b8a-5372-9b90-0c9aee199e5d\n']);
});

test('Text: the real API\'s counts, a case style, and Turkish casing', async ({ page }) => {
  await startReal(page);
  await open(page, 'text_case');
  await expect(page.locator('#b-act')).toBeDisabled();
  await page.locator('#dvx-in').fill('Hello brave world\nSecond Iline');
  await expect(page.locator('#v-tool')).toContainText('5 words · 30 characters · 2 lines');
  await page.locator('[data-dvsel="style"]').selectOption('snake_case');
  await expect(page.locator('#dvx-job')).toContainText('hello_brave_world');
  await page.locator('[data-dvsel="style"]').selectOption('lowercase');
  await page.locator('[data-dvsel="locale"]').selectOption('Turkish');
  await expect(page.locator('#dvx-job')).toContainText('second ıline');
  await page.locator('#b-act').click();
  await expect.poll(async () => (await copied(page)).at(-1)).toContain('second ıline');
  expect(await buttonCount(page)).toBe(1);
});

test('QR code: Copy image puts a PNG on the clipboard; a logo raises the error correction to H and removing it puts M back', async ({ page }) => {
  const { posts } = await startReal(page);
  await open(page, 'qr_generator');
  await page.locator('#v-tool [data-fk="url"]').fill('https://officekit.app');
  await expect(page.locator('#fi-qrv img')).toBeVisible();
  await page.evaluate(() => {
    window.__clip = [];
    Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { write: async items => { window.__clip.push(Object.keys(items[0].items)); } } });
    window.ClipboardItem = class { constructor(items) { this.items = items; } };
  });
  await page.locator('#abar .btn', { hasText: 'Copy image' }).click();
  await expect(page.getByText('Image copied. Paste it into a document.').first()).toBeVisible();
  expect(await page.evaluate(() => window.__clip)).toEqual([['image/png']]);
  expect(await buttonCount(page)).toBeLessThanOrEqual(3);
  expect(last(posts, '/api/developer/qr-codes').error_correction).toBe('M');
  const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64');
  const fc = page.waitForEvent('filechooser');
  await page.locator('#v-tool [data-fi="logo"]').click();
  await (await fc).setFiles({ name: 'logo.png', mimeType: 'image/png', buffer: png });
  await expect.poll(() => last(posts, '/api/developer/qr-codes').error_correction).toBe('H');
  await expect(page.locator('#v-tool [data-fi="logo"]')).toHaveText('Remove logo');
  await page.locator('#v-tool [data-fi="logo"]').click();
  await expect(page.locator('#v-tool [data-fi="logo"]')).toHaveText('Add a logo…');
  await expect.poll(() => last(posts, '/api/developer/qr-codes').error_correction).toBe('M');
  expect(await calls(page, 'result_save')).toEqual([]);
});
