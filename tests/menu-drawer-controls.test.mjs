import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const workspace = fs.readFileSync(path.join(root, 'assets/officekit-workspace.js'), 'utf8');
const drawers = fs.readFileSync(path.join(root, 'src-tauri/macos-drawers.swift'), 'utf8');
const native = fs.readFileSync(path.join(root, 'src-tauri/src/workspace_native.rs'), 'utf8');
const refresh = workspace.match(/async function officekitRefreshMenuDrawersAfterQuit\(\)[\s\S]*?\n}/)?.[0];

test('CPU has Apps and Cores tabs and Memory has Apps and Breakdown; the list sits under the tabs (UI item 10)', () => {
  assert.match(drawers, /if let second = menuDrawerSecondTab\(model\.id\) \{\s*stack\.addArrangedSubview\(statsTabs\(for: model, second: second\)\)/);
  assert.match(drawers, /labels: \["Apps", second\], trackingMode: \.selectOne/);
  assert.match(drawers, /if statsHistoryTab\.contains\(model\.id\) \{\s*showsRows = false/);
  assert.ok(drawers.indexOf('statsTabs(for: model, second: second)') < drawers.indexOf('if showsRows, !model.rows.isEmpty'));
  assert.match(drawers, /private func selectStatsTab\(_ sender: NSSegmentedControl\)[\s\S]*?refreshOpenPopover\(animated: true\)/);
  assert.doesNotMatch(drawers, /DrawerRingView/, 'no big rings');
  assert.match(drawers, /private func headerView\(_ model: MenuDrawerModel\) -> NSStackView \{[\s\S]*?header\.setAccessibilityLabel\(menuDrawerHeaderAnnouncement\(heading: model\.heading, head: head\)\)/, 'VoiceOver reads the header value first');
  assert.ok(drawers.indexOf('stack.addArrangedSubview(headerView(model))') < drawers.indexOf('metersView(meters)'), 'the header comes first');
});

test('list rows are 26 pt with Quit only on the hovered or selected row, and the keyboard drives the list', () => {
  const row = drawers.match(/private final class DrawerRowView: NSView, DrawerAdoptable \{[\s\S]*?\n\}\n/)?.[0] || '';
  assert.match(row, /heightAnchor\.constraint\(equalToConstant: CGFloat\(menuDrawerRowHeight\)\)/);
  assert.match(row, /let showsQuit = menuDrawerQuitShown\(killable: row\.killable, hovered: hovered, selected: selected\)\s*quit\.isHidden = !showsQuit\s*bar\.isHidden = showsQuit/);
  assert.match(row, /override func mouseEntered[\s\S]*?hovered = true/);
  assert.match(row, /override func mouseExited[\s\S]*?hovered = false/);
  assert.match(row, /menuDrawerProcessCount\(next\.count\)/, 'the grey process count follows the name');
  assert.match(row, /setAccessibilityCustomActions\(next\.killable \? \[NSAccessibilityCustomAction\(name: "Quit/, 'VoiceOver can quit a row without hovering');
  const keys = drawers.match(/private func handleKey\(_ event: NSEvent\) -> Bool \{[\s\S]*?\n    \}\n/)?.[0] || '';
  assert.match(keys, /menuDrawerKey\(keyCode: event\.keyCode, command: event\.modifierFlags\.contains\(\.command\)\)/);
  assert.match(keys, /case \.close:\s*closePopover\(\)/);
  assert.match(keys, /menuDrawerMoveSelection\(index, count: pids\.count, down: key == \.down\)/);
  assert.match(keys, /case \.quit:[\s\S]*?row\.killable, pid >= 2[\s\S]*?beginQuit\(Int32\(pid\)\)/, 'Return or Command-Q asks first, through the same confirmation');
  assert.match(drawers, /override func performKeyEquivalent\(with event: NSEvent\) -> Bool \{\s*if event\.modifierFlags\.contains\(\.command\), event\.keyCode == 12, onKey\?\(event\) == true \{ return true \}/, 'Command-Q on a row never reaches the app menu');
});

test('drawer views refresh in place and the quit confirmation still asks first', () => {
  assert.match(drawers, /NSWorkspace\.shared\.accessibilityDisplayShouldReduceMotion/);
  assert.match(drawers, /let host = DrawerHostController\(content: makeViewController\(model\)\.view\)\s*popover\.contentViewController = host/, 'one host controller keeps the popover in place');
  assert.match(drawers, /let eased = 1 - pow\(1 - progress, 4\)[\s\S]*?popover\?\.contentSize = NSSize/, 'the height is stepped every frame on an ease-out curve');
  assert.match(drawers, /hasPrefix\("drawer-tabs-"\)[\s\S]*?newBody\.forEach \{ \$0\.alphaValue = 0 \}/, 'only the body under the tab bar fades; the header, rings and tabs never blink');
  assert.match(drawers, /if !animated, focusIdentifier == nil, pendingQuitPid == nil, host\.update\(with: content, in: popover\) \{\s*return/, 'routine refreshes update the shown views in place');
  for (const view of ['DrawerMeterView', 'DrawerHistoryView', 'DrawerCoresView', 'DrawerSegmentBar', 'DrawerRowView']) {
    assert.match(drawers, new RegExp(`private final class ${view}: NSView, DrawerAdoptable`), `${view} takes new values in place`);
  }
  assert.match(drawers, /if let activeQuitRow \{\s*stack\.addArrangedSubview\(processQuitPrompt\(for: activeQuitRow\)\)\s*\} else \{\s*stack\.addArrangedSubview\(separator\(\)\)\s*stack\.addArrangedSubview\(footerView\(model\)\)/, 'the footer links give way to the quit confirmation');
  assert.equal(drawers.match(/layerContentsRedrawPolicy = \.onSetNeedsDisplay/g)?.length, 4, 'every drawn view is layer-backed so a refresh never flashes');
  assert.match(drawers, /next\.fractions\.count == grown\.count \+ 1 && Array\(next\.fractions\.dropLast\(\)\) == grown/, 'a new sample slides the bars instead of repainting the chart');
  assert.match(drawers, /was\.tag == now\.tag, was\.action == now\.action, was\.target === now\.target/, 'a Quit button is only kept for the same process');
  assert.match(drawers, /if !animated, focusIdentifier == nil, host\.isAnimating \{ return \}/, 'data refreshes do not cut a transition short');
  assert.match(drawers, /NSEvent\.pressedMouseButtons != 0 \{ return \}/, 'a refresh never rebuilds buttons mid-press');
  assert.match(drawers, /private func resetDrawerState\(\)[\s\S]*?statsHistoryTab\.removeAll\(\)/);
  assert.match(drawers, /private func closePopover\(\)[\s\S]*?resetDrawerState\(\)/);
  assert.match(drawers, /func popoverDidClose\([\s\S]*?resetDrawerState\(\)/);
  assert.match(drawers, /func popoverDidClose\([\s\S]*?closed !== current \{ return \}[\s\S]*?resetDrawerState\(\)/, 'a late close of the old drawer must not clear the newly opened one');
  assert.match(drawers, /private func quitRow\(_ sender: NSButton\) \{\s*beginQuit\(Int32\(sender\.tag\)\)/);
  assert.match(drawers, /private func beginQuit\(_ pid: Int32\) \{\s*guard pid >= 2 else \{ return \}\s*pendingQuitPid = pid[\s\S]*?refreshOpenPopover\(focusIdentifier: "drawer-quit-cancel"\)/);
  assert.doesNotMatch(drawers.match(/@objc private func quitRow\(_ sender: NSButton\)[\s\S]*?\n    }/)?.[0] || '', /closePopover\(/);
  assert.match(drawers, /quit\.refusesFirstResponder = false[\s\S]*?quit\.focusRingType = \.default/);
  assert.match(drawers, /window\.makeFirstResponder\(target\)/);
  assert.match(drawers, /NSAccessibility\.post\(element: content, notification: \.announcementRequested/);
  assert.match(drawers, /if lastQuitAnnouncement != announcement \{[\s\S]*?lastQuitAnnouncement = announcement/);
  assert.match(drawers, /card\.setAccessibilityRole\(\.group\)[\s\S]*?card\.setAccessibilityLabel\("Quit confirmation for/);
  assert.match(drawers, /private final class DrawerFocusableStackView: NSStackView \{\s*override var acceptsFirstResponder: Bool \{ true \}/);
  const prompt = drawers.match(/private func processQuitPrompt\(for row: MenuDrawerRow\) -> NSView \{[\s\S]*?\n    }/)?.[0] || '';
  assert.match(prompt, /let card = DrawerFocusableStackView\(\)/);
  assert.match(prompt, /card\.identifier = NSUserInterfaceItemIdentifier\("drawer-quit-status"\)[\s\S]*?card\.focusRingType = \.default/);
  assert.match(drawers, /quitInProgress = true[\s\S]*?refreshOpenPopover\(focusIdentifier: "drawer-quit-status"\)/);
  const update = drawers.match(/func update\(_ newModels: \[MenuDrawerModel\]\)[\s\S]*?\n    }/)?.[0] || '';
  assert.match(update, /refreshOpenPopover\(\)/);
  assert.doesNotMatch(update, /contentViewController = makeViewController/);
});

test('Quit requires the in-drawer confirmation and a successful response refreshes rows', async () => {
  const handler = workspace.match(/async function officekitRunMenuDrawerQuit\(pid\)[\s\S]*?\n}/)?.[0];
  assert.ok(handler, 'drawer quit handler exists');
  let requests = 0;
  let refreshes = 0;
  let postedBody;
  const context = {
    Number, Map, Error, fetch: async (_url, options) => {
      requests += 1;
      postedBody = JSON.parse(options.body);
      return { ok: true, json: async () => ({ success: true }) };
    },
    officekitApiUrl: value => value,
    officekitDrawerNames: new Map([[812, 'Editor']]),
    officekitLatestMetrics: { cpu_percent: 5 },
    officekitUpdateDrawers: async () => { refreshes += 1; },
    officekitRefreshQuickStats: async () => { refreshes += 1; },
  };
  const sandbox = vm.createContext(context);
  vm.runInContext(`let officekitMenuQuitFeedback = null; let officekitMenuQuitBusy = false; ${refresh}\n${handler}\nglobalThis.run = officekitRunMenuDrawerQuit; globalThis.state = () => officekitMenuQuitFeedback;`, sandbox);
  assert.equal(requests, 0, 'loading the handler does not terminate a process');
  await sandbox.run(812);
  assert.equal(requests, 1);
  assert.deepEqual(postedBody, { pid: 812, force: false });
  assert.equal(refreshes, 2, 'drawer rows refresh before and after the request');
  assert.equal(context.state(), null, 'success clears inline quit feedback');
});

test('Quit failures stay bounded in the drawer and never show/focus the app window', async () => {
  const handler = workspace.match(/async function officekitRunMenuDrawerQuit\(pid\)[\s\S]*?\n}/)?.[0];
  let feedback;
  const context = {
    Number, Map, Error, fetch: async () => ({ ok: false, json: async () => ({ detail: 'Permission denied'.repeat(20) }) }),
    officekitApiUrl: value => value,
    officekitDrawerNames: new Map([[812, 'Editor']]),
    officekitLatestMetrics: { cpu_percent: 5 },
    officekitUpdateDrawers: async () => { feedback = context.state(); },
    officekitRefreshQuickStats: async () => {},
  };
  const sandbox = vm.createContext(context);
  vm.runInContext(`let officekitMenuQuitFeedback = null; let officekitMenuQuitBusy = false; ${refresh}\n${handler}\nglobalThis.run = officekitRunMenuDrawerQuit; globalThis.state = () => officekitMenuQuitFeedback;`, sandbox);
  await sandbox.run(812);
  assert.equal(sandbox.state().state, 'error');
  assert.ok(sandbox.state().message.length <= 120);
  assert.match(native.match(/extern "C" fn on_menu_drawer_quit\(pid: i32\)[\s\S]*?\n}/)?.[0] || '', /app\.emit\("quick-access"/);
  assert.doesNotMatch(native.match(/extern "C" fn on_menu_drawer_quit\(pid: i32\)[\s\S]*?\n}/)?.[0] || '', /window\.show\(\)|set_focus\(/);
  assert.ok(feedback, 'error feedback is published into the native drawer model');
});

test('Report this keeps an unsent draft and pre-fills only an empty form', () => {
  const start = workspace.indexOf('function officekitReportDesktopsUnavailable(osVersion) {');
  assert.notEqual(start, -1);
  const end = workspace.indexOf('\nlet officekitDrawerNames', start);
  const reportFunction = workspace.slice(start, end);
  const run = (draft) => {
    const elements = {
      'ticket-type': { value: draft.type ?? 'feature' },
      'ticket-title': { value: draft.title ?? '' },
      'ticket-desc': { value: draft.description ?? '', focus() { this.focused = true; } },
    };
    let opened = 0;
    const sandbox = vm.createContext({
      document: { getElementById: id => elements[id] ?? null },
      openSupportModal: () => { opened += 1; },
      updateSupportFeedbackFields: () => {},
    });
    vm.runInContext(`${reportFunction}\nglobalThis.report = officekitReportDesktopsUnavailable;`, sandbox);
    sandbox.report('14.5');
    assert.equal(opened, 1, 'the form still opens');
    return elements;
  };

  const empty = run({});
  assert.equal(empty['ticket-type'].value, 'bug');
  assert.equal(empty['ticket-title'].value, 'Desktops unavailable on macOS 14.5');
  assert.match(empty['ticket-desc'].value, /macOS 14\.5\.$/);

  const drafted = run({ type: 'feature', title: 'Export is slow', description: 'Half-written note' });
  assert.equal(drafted['ticket-type'].value, 'feature', 'the chosen type is kept');
  assert.equal(drafted['ticket-title'].value, 'Export is slow', 'an unsent title is kept');
  assert.equal(drafted['ticket-desc'].value, 'Half-written note', 'an unsent description is kept');
});

test('Cancel clears the inline prompt without terminating the app or closing OfficeKit', async () => {
  const cancelHandler = workspace.match(/async function officekitCancelMenuDrawerQuit\(pid\)[\s\S]*?\n}/)?.[0];
  assert.ok(cancelHandler, 'drawer quit cancel handler exists');
  let requests = 0;
  let refreshes = 0;
  const context = {
    Number, Map, Error, fetch: async () => { requests += 1; return { ok: true, json: async () => ({ success: true }) }; },
    officekitApiUrl: value => value,
    officekitDrawerNames: new Map(),
    officekitLatestMetrics: { cpu_percent: 5 },
    officekitUpdateDrawers: async () => { refreshes += 1; },
    officekitRefreshQuickStats: async () => { refreshes += 1; },
  };
  const sandbox = vm.createContext(context);
  vm.runInContext(`let officekitMenuQuitFeedback = {pid: 812, state: 'error', message: 'Permission denied'}; let officekitMenuQuitBusy = false; ${refresh}\n${cancelHandler}\nglobalThis.cancel = officekitCancelMenuDrawerQuit; globalThis.state = () => officekitMenuQuitFeedback;`, sandbox);
  await sandbox.cancel(812);
  assert.equal(requests, 0, 'cancelling sends no process termination request');
  assert.equal(refreshes, 1, 'cancellation refreshes the drawer in place');
  assert.equal(sandbox.state(), null, 'cancellation clears inline feedback');

  const cancelAction = drawers.match(/@objc private func cancelQuit\(_ sender: NSButton\)[\s\S]*?\n    }/)?.[0] || '';
  assert.match(cancelAction, /clearPendingQuit\(\)/);
  assert.match(cancelAction, /refreshOpenPopover\(focusIdentifier: pid\.map/);
  assert.match(cancelAction, /quitCancelCallback\?\(pid\)/);
  assert.doesNotMatch(cancelAction, /quitCallback\?\(/);
});
