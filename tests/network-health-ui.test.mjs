import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const html = fs.readFileSync(path.join(root, 'index.html'), 'utf8');
const js = fs.readFileSync(path.join(root, 'assets/officekit-workspace.js'), 'utf8');
const swift = fs.readFileSync(path.join(root, 'src-tauri/macos-drawers.swift'), 'utf8');
// The menu-bar network check in the redesigned app: the shell's quick-access event is checked and routed by
// ui/data/native.js, ui/wire/native.js hands 'network-check' to OfficeKitMenuFeed.networkCheck, and that is 1.0.190's
// officekitRunMenuNetworkHealthCheck (assets/officekit-workspace.js, bundled whole by scripts/build-app-ui.mjs).
const nativeEvents = fs.readFileSync(path.join(root, 'ui/data/native.js'), 'utf8');
const nativeWire = fs.readFileSync(path.join(root, 'ui/wire/native.js'), 'utf8');
const build = fs.readFileSync(path.join(root, 'scripts/build-app-ui.mjs'), 'utf8');

function extract(source, pattern, label) {
  const match = source.match(pattern);
  assert.ok(match?.[0], `${label} exists`);
  return match[0];
}

const validation = extract(js, /function officekitNetworkHealthResponseIsValid\([\s\S]*?\n}/, 'health response validation');
const presentation = extract(js, /function officekitNetworkHealthPresentation\([\s\S]*?\n}/, 'native menu result presentation');
const check = extract(js, /async function officekitRunMenuNetworkHealthCheck\([\s\S]*?\n}/, 'native menu network check action');
const rust = fs.readFileSync(path.join(root, 'src-tauri/src/workspace_native.rs'), 'utf8');

function client(result, ok = true) {
  let calls = 0;
  let publishes = 0;
  let quickAccessHandler = null;
  const context = {
    fetch: async (url, options) => {
      calls += 1;
      assert.equal(url, '/api/network/health');
      assert.equal(options.method, 'POST');
      assert.equal(options.cache, 'no-store');
      return { ok, json: async () => result };
    },
    officekitApiUrl: value => value,
    officekitNetworkHealthResponseIsValid: value => context.validate(value),
    officekitNetworkHealthPresentation: value => context.present(value),
    officekitPublishMenuDrawers: async () => { publishes += 1; },
    switchTab() {}, officekitRefreshQuickStats() {},
    Date, Number, Math, Array, Error,
  };
  vm.runInNewContext(`
    let officekitNetworkCheckBusy = false;
    let officekitMenuNetworkHealth = null;
    let officekitNetworkHealthRev = 0;
    ${validation}\n${presentation}\n${check}
    const checkRun = officekitRunMenuNetworkHealthCheck;
    officekitRunMenuNetworkHealthCheck = (...args) => { globalThis.checkPromise = checkRun(...args); };
    globalThis.validate = officekitNetworkHealthResponseIsValid;
    globalThis.present = officekitNetworkHealthPresentation;
    globalThis.run = officekitRunMenuNetworkHealthCheck;
    globalThis.health = () => officekitMenuNetworkHealth;
    globalThis.busy = () => officekitNetworkCheckBusy;
  `, context);
  // The new window's listener (ui/data/native.js), with the one handler ui/wire/native.js gives it for this action.
  const page = {};
  vm.runInNewContext(nativeEvents, { window: page, Promise, Number, Object, String, RegExp });
  const bind = () => page.OfficeKitNative.bind({ listen: async (eventName, handler) => { if (eventName === 'quick-access') quickAccessHandler = handler; }, emit: async () => {} },
    new Proxy({}, { get: (_, name) => (name === 'networkCheck' ? () => context.run() : () => {}) }));
  return { context, bind, dispatch: event => quickAccessHandler(event), calls: () => calls, publishes: () => publishes };
}

const wired = {
  status: 'healthy', headline: 'Connection looks healthy', detail: 'The gateway and internet responded normally.', link_type: 'wired', interface: 'Ethernet 2',
  router_median_ms: 3.2, router_loss_percent: 0, internet_median_ms: 18.5, internet_loss_percent: 0, checked_at: '2026-10-27T10:00:00Z',
};

test('native menu check is opt-in and publishes wired LAN results', async () => {
  const app = client(wired);
  await app.bind();
  assert.equal(app.calls(), 0, 'registering the native action sends no diagnostic request');
  await app.dispatch({ payload: { action: 'network-check' } });
  await app.context.checkPromise;
  assert.equal(app.calls(), 1, 'one native event sends exactly one explicit health request');
  assert.equal(app.publishes(), 2, 'the native drawer shows checking and final results');
  assert.equal(app.context.health().connection, 'Wired · Ethernet 2');
  assert.equal(app.context.health().router, 'Fast · 3.2 ms');
  assert.equal(app.context.health().internet, '18.5 ms');
  assert.equal(app.context.busy(), false);
});

test('slow router and ISP diagnoses use distinct tones and retain measurement details', () => {
  const app = client({
    ...wired, status: 'internet_slow', headline: 'Slow: ISP, not Wi-Fi', detail: 'The gateway is quick, while internet responses are slow or missing.',
    link_type: 'wifi', interface: 'en1', router_median_ms: 4, internet_median_ms: 186,
  });
  const health = app.context.present({
    ...wired, status: 'internet_slow', headline: 'Slow: ISP, not Wi-Fi', detail: 'The gateway is quick, while internet responses are slow or missing.',
    link_type: 'wifi', interface: 'en1', router_median_ms: 4, internet_median_ms: 186,
  });
  assert.equal(health.tone, 'orange');
  assert.equal(health.routerTone, 'teal');
  assert.equal(health.internetTone, 'red');
  assert.equal(health.connection, 'Wi-Fi · en1');
  assert.match(health.router, /Fast · 4 ms/);
  assert.match(health.internet, /186 ms/);
});

test('incomplete router readings stay neutral instead of claiming a fast router', () => {
  const app = client({
    ...wired, status: 'incomplete', headline: 'Measurement incomplete', detail: 'Not enough internet replies to compare router and internet timing.',
    router_median_ms: 92, router_loss_percent: 0, internet_median_ms: null,
  });
  const health = app.context.present({
    ...wired, status: 'incomplete', headline: 'Measurement incomplete', detail: 'Not enough internet replies to compare router and internet timing.',
    router_median_ms: 92, router_loss_percent: 0, internet_median_ms: null,
  });
  assert.equal(health.router, '92 ms');
  assert.equal(health.routerTone, 'grey');
});

test('failed checks clear previous readings and show a bounded unavailable state', async () => {
  const app = client({ detail: 'Route unavailable.' }, false);
  app.context.run();
  await app.context.checkPromise;
  assert.equal(app.context.health().headline, 'Network check unavailable');
  assert.equal(app.context.health().router, 'Unavailable');
  assert.equal(app.context.health().internet, 'Unavailable');
  assert.equal(app.context.health().tone, 'red');
  assert.ok(app.context.health().detail.length <= 120);
});

test('malformed successful responses are rejected', async () => {
  const app = client({ ...wired, router_median_ms: 'fast' });
  app.context.run();
  await app.context.checkPromise;
  assert.equal(app.context.health().headline, 'Network check unavailable');
});

test('opening the Network drawer starts the check unless one finished in the last minute', () => {
  assert.match(js, /OFFICEKIT_NETWORK_CHECK_MAX_AGE_MS = 60 \* 1000/);
  assert.match(js, /networkCheckAuto: !officekitNetworkCheckBusy && Date\.now\(\) - officekitNetworkCheckedAt > OFFICEKIT_NETWORK_CHECK_MAX_AGE_MS/);
  assert.match(js, /officekitNetworkCheckedAt = Date\.now\(\)/);
  assert.match(swift, /model\.networkCheckAuto, !model\.networkCheckBusy[\s\S]*?networkCheckCallback\?\(\)/);
});

test('Run again and Network settings are footer links: Check again, Settings, then Activity Monitor on the right', () => {
  const footer = extract(swift, /private func footerView\(_ model: MenuDrawerModel\) -> NSView \{[\s\S]*?\n    \}\n/, 'footer builder');
  assert.match(footer, /menuDrawerFooterLinks\(networkCheck: model\.networkCheckAction, networkBusy: model\.networkCheckBusy,/);
  assert.match(footer, /if link == \.activityMonitor, links\.count > 1 \{ views\.append\(DrawerSpacer\(\)\) \}/);
  const link = extract(swift, /private func linkButton\([\s\S]*?\n    \}\n/, 'link builder');
  assert.match(link, /case \.checkNetwork:\s*action = #selector\(runNetworkCheck\(_:\)\)/);
  assert.match(link, /case \.settings\(let pane\):\s*action = #selector\(openSettingsPane\(_:\)\)\s*identifier = pane\s*accessibility = menuDrawerSettingsPanes\[pane\]\?\.title/);
  assert.match(link, /button\.isEnabled = !\(link == \.checkNetwork\("Checking…"\)\)/, 'a running check cannot be started twice');
});

test('diagnostics live in the native Mac popover, not the app header', () => {
  assert.doesNotMatch(html, /officekit-network-popover|officekit-network-trigger/);
  assert.match(nativeEvents, /'network-check': h => h\.networkCheck\(\)/);
  assert.match(nativeWire, /networkCheck:\(\)=>F\.networkCheck\(\)/);
  assert.match(build, /networkCheck:officekitRunMenuNetworkHealthCheck/);
  assert.match(js, /networkHealth: officekitMenuNetworkHealth, networkCheck: true/);
  assert.match(swift, /openNetworkCheck|runNetworkCheck/);
  assert.match(swift, /if model\.networkCheckAction \{\s*networkHealthViews\(model\)\.forEach/);
  const linkButton = extract(swift, /let button = PointerButton\(title: menuDrawerLinkTitle\(link\), target: self, action: action\)/, 'network link wiring');
  assert.ok(linkButton);
  const networkAction = extract(swift, /@objc private func runNetworkCheck\(_ sender: NSButton\) \{[\s\S]*?\n    \}/, 'native check action');
  assert.match(networkAction, /networkCheckCallback\?\(\)/);
  const swiftCallbackSetter = extract(swift, /@_cdecl\("officekit_drawers_set_network_check_callback"\)[\s\S]*?\n\}/, 'native callback setter');
  assert.match(swiftCallbackSetter, /MenuDrawerController\.shared\.networkCheckCallback = callback/);
  assert.match(swift, /button\.refusesFirstResponder = false\s*button\.focusRingType = \.default/, 'footer links take keyboard focus');
  assert.match(rust, /fn drawer_network_check_event\(\)[\s\S]*?json!\(\{"action":"network-check"\}\)/);
  assert.match(rust, /fn officekit_drawers_set_network_check_callback\(callback: extern "C" fn\(\)\)/);
  assert.match(swift, /@_cdecl\("officekit_drawers_set_network_check_callback"\)/);
  const registerDrawers = extract(rust, /pub fn menu_drawers_update\([\s\S]*?\n\}/, 'native callback registration');
  assert.match(registerDrawers, /officekit_drawers_set_network_check_callback\(on_menu_drawer_network_check\)/);
  const rustCallback = extract(rust, /extern "C" fn on_menu_drawer_network_check\(\) \{[\s\S]*?\n\}/, 'native event callback');
  assert.match(rustCallback, /app\.emit\("quick-access", drawer_network_check_event\(\)\)/);
});
