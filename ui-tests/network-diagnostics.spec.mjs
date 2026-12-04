import { test, expect } from '@playwright/test';

// Network diagnostics: one page, one host field, This Mac on open (UI item 11, mock developer-tools 2026-12-04).
const apiPort = process.env.OFFICEKIT_UI_TEST_API_PORT || '19873';
const uiPort = process.env.OFFICEKIT_UI_TEST_UI_PORT || '19874';

let externalRequests;
let diagnosticRequests;
let pageErrors;
// Per-test stubs for /api/network/* answers; anything not stubbed goes to the real local test API.
let stubs;

test.beforeEach(async ({ context, page }) => {
  externalRequests = [];
  diagnosticRequests = [];
  pageErrors = [];
  stubs = {};
  page.on('pageerror', error => pageErrors.push(error.message));
  page.on('request', request => {
    const path = new URL(request.url()).pathname;
    if (path.startsWith('/api/network/')) diagnosticRequests.push({ path, body: request.postDataJSON() });
  });
  await context.route('**/*', async route => {
    const url = new URL(route.request().url());
    if (url.origin !== `http://127.0.0.1:${uiPort}`) {
      externalRequests.push(url.href);
      await route.abort();
    } else if (url.pathname.startsWith('/api/')) {
      const request = route.request();
      const stub = stubs[url.pathname];
      if (stub) {
        await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(stub(request.postDataJSON())) });
        return;
      }
      await route.continue({
        url: `http://127.0.0.1:${apiPort}${url.pathname}${url.search}`,
        headers: { ...request.headers(), authorization: `Bearer ${process.env.OFFICEKIT_UI_TEST_TOKEN}` },
      });
    } else {
      await route.continue();
    }
  });
  await page.goto('/');
  await page.locator('[data-sidebar-tab="tools"]').click();
});

test.afterEach(() => {
  expect(externalRequests).toEqual([]);
  expect(pageErrors).toEqual([]);
});

const countedButtons = page => page.locator('#tab-network').evaluate(root => [...root.querySelectorAll('button')]
  .filter(button => button.getClientRects().length && !button.closest('[hidden]'))
  .filter(button => !button.matches('.ok-text-link, .ok-segment, .ok-row-action, [role="tab"], [aria-pressed]'))
  .map(button => button.textContent.trim()));

const dns = (hostname, type, status, records = []) => ({ hostname, record_type: type, status, records, truncated: false, nameserver: null, duration_ms: 12 });
const reachable = target => ({ target, status: 'reachable', packets_sent: 4, packets_received: 4, packet_loss_percent: 0, latency_ms: { min: 10.5, avg: 12.25, max: 15, stddev: 1.5 } });
const macResult = include => ({
  include_addresses: include,
  privacy_notice: include ? 'Contains local IP addresses. Copy or export only the addresses you select.' : 'Local IP addresses are hidden. Include addresses only when you want to view them.',
  interfaces: [
    { name: 'en0', is_up: true, address_count: 1, addresses_hidden: !include, addresses: include ? [{ family: 'IPv4', address: '192.168.1.20', netmask: '255.255.255.0', broadcast: '192.168.1.255' }] : [] },
    { name: 'en1', is_up: false, address_count: 0, addresses_hidden: !include, addresses: [] },
  ],
  truncated: false,
  active: { interface: 'en0', link_type: 'wifi', router: include ? '192.168.1.1' : null, dns_servers: include ? ['192.168.1.1'] : [] },
});

async function openNetwork(page, query = 'DNS Lookup', id = 'network_dns') {
  await page.locator('#tool-gallery-search').fill(query);
  await page.locator(`[data-open-tool="${id}"]`).click();
  await expect(page.locator('#network-heading')).toBeVisible();
}

test('Enter on one host runs DNS and then ping, with one Copy report button', async ({ page }) => {
  stubs['/api/network/dns'] = body => dns(body.hostname, body.record_type, body.record_type === 'A' ? 'success' : 'no_records', body.record_type === 'A' ? ['93.184.215.14'] : []);
  stubs['/api/network/ping'] = body => reachable(body.target);
  stubs['/api/network/interfaces'] = body => macResult(body.include_addresses);
  await openNetwork(page);
  await expect(page.locator('#network-host-input')).toBeFocused();
  expect(await countedButtons(page)).toEqual(['Copy report']);
  await expect(page.locator('#network-copy')).toBeDisabled();

  await page.locator('#network-host-input').fill('https://Example.com/path');
  await page.locator('#network-host-input').press('Enter');
  await expect(page.locator('#network-status')).toContainText('Checked', { timeout: 10_000 });
  const pingCard = page.locator('[data-network-card="ping"]');
  await expect(pingCard).toContainText('Reachable');
  await expect(pingCard).toContainText('4 of 4 replies');
  await expect(pingCard).toContainText('Jitter');
  await expect(pingCard).toContainText('1.50 ms');
  await expect(page.locator('[data-network-card="dns"]')).toContainText('93.184.215.14');
  const dnsCalls = diagnosticRequests.filter(call => call.path === '/api/network/dns');
  expect(dnsCalls.map(call => call.body.record_type)).toEqual(['A', 'AAAA', 'CNAME', 'NS', 'MX', 'TXT']);
  expect(dnsCalls.every(call => call.body.hostname === 'example.com')).toBe(true);
  expect(diagnosticRequests.filter(call => call.path === '/api/network/ping').map(call => call.body)).toEqual([{ target: 'example.com', count: 4, timeout_seconds: 7 }]);
  expect(await countedButtons(page)).toEqual(['Copy report']);
  await expect(page.locator('#network-copy')).toBeEnabled();
  await expect(page.locator('#network-recent [data-network-host="example.com"]')).toBeVisible();
});

test('a host that does not exist skips ping and says why; an invalid host asks again without a request', async ({ page }) => {
  stubs['/api/network/dns'] = body => dns(body.hostname, body.record_type, 'nxdomain');
  stubs['/api/network/interfaces'] = body => macResult(body.include_addresses);
  await openNetwork(page);
  await page.locator('#network-host-input').fill('exmaple-not-real.com');
  await page.locator('#network-host-input').press('Enter');
  await expect(page.locator('[data-network-card="stop"]')).toContainText("exmaple-not-real.com doesn't exist. Check the spelling.", { timeout: 10_000 });
  await expect(page.locator('[data-network-card="dns"]')).toHaveCount(0);
  expect(diagnosticRequests.some(call => call.path === '/api/network/ping')).toBe(false);
  await expect(page.locator('#network-status')).toContainText('ping skipped');

  const before = diagnosticRequests.length;
  await page.locator('#network-host-input').fill('not a host/name');
  await page.locator('#network-host-input').press('Enter');
  await expect(page.locator('#network-status')).toHaveText('Enter a host name such as example.com, or an IP address.');
  await expect(page.locator('#network-host-input')).toHaveAttribute('aria-invalid', 'true');
  expect(diagnosticRequests.slice(before).filter(call => call.path !== '/api/network/interfaces')).toEqual([]);
});

test('an IP address is pinged without a DNS lookup, and record text stays text', async ({ page }) => {
  stubs['/api/network/ping'] = body => reachable(body.target);
  stubs['/api/network/dns'] = body => dns(body.hostname, body.record_type, 'success', ['<img src=x onerror=alert(1)>']);
  stubs['/api/network/interfaces'] = body => macResult(body.include_addresses);
  await openNetwork(page, 'Ping', 'network_ping');
  await page.locator('#network-host-input').fill('127.0.0.1');
  await page.locator('#network-host-input').press('Enter');
  await expect(page.locator('[data-network-card="ping"]')).toContainText('Reachable', { timeout: 10_000 });
  expect(diagnosticRequests.some(call => call.path === '/api/network/dns')).toBe(false);

  await page.locator('#network-options summary').click();
  await page.locator('#network-dns-record-type').selectOption('TXT');
  await page.locator('#network-host-input').fill('example.org');
  await page.locator('#network-host-input').press('Enter');
  await expect(page.locator('[data-network-card="dns"]')).toContainText('<img src=x onerror=alert(1)>', { timeout: 10_000 });
  expect(await page.locator('[data-network-card="dns"] img').count()).toBe(0);
});

test('This Mac loads on open with the active connection first and one Copy all button', async ({ page }) => {
  stubs['/api/network/interfaces'] = body => macResult(body.include_addresses);
  await openNetwork(page, 'Network Interfaces', 'network_interfaces');
  await expect(page.locator('#network-tab-mac')).toHaveAttribute('aria-selected', 'true');
  const mac = page.locator('[data-network-card="mac"]');
  await expect(mac).toContainText('Online via Wi-Fi');
  await expect(mac).toContainText('192.168.1.20');
  await expect(mac).toContainText('Router');
  await expect(page.locator('#network-status')).toContainText('nothing sent');
  expect(await countedButtons(page)).toEqual(['Copy all']);
  await expect(page.locator('#network-copy')).toBeEnabled();
  expect(diagnosticRequests.filter(call => call.path === '/api/network/interfaces').at(-1).body).toEqual({ include_addresses: true });
  expect(diagnosticRequests.some(call => call.path !== '/api/network/interfaces')).toBe(false);

  const others = page.locator('[data-network-card="others"]');
  await expect(others).toContainText('1 inactive (en1)');
  await expect(others.locator('table')).toHaveCount(0);
  await others.locator('[data-network-others]').click();
  await expect(others.locator('table')).toContainText('en1');

  await page.locator('#network-tab-host').click();
  await expect(page.locator('#network-panel-host')).toBeVisible();
  expect(await countedButtons(page)).toEqual(['Copy report']);
});

test('the real local API answers This Mac without sending anything off the machine', async ({ page }) => {
  await openNetwork(page, 'Network Interfaces', 'network_interfaces');
  await expect(page.locator('#network-mac-result .ok-devlive-card').first()).toBeVisible({ timeout: 10_000 });
  await expect(page.locator('#network-status')).toContainText(/nothing sent|Couldn't read/);
});
