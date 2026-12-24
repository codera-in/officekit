import { test, expect } from '@playwright/test';

const shots = process.env.OFFICEKIT_UI_SHOTS_DIR;

// The Quick controls window is 316 px wide (a 300 px card on an 8 px transparent margin).
const panel = { width: 316, height: 720 };

test('Quick controls matches the prototype: 38 px rows with the state under the name, labelled menu-bar chips, links instead of buttons (UI item 10)', async ({ page }) => {
  await page.addInitScript(() => {
    const state = {
      speechToText: true, speechCoach: true, listenIn: false, meetingRecorder: false, windowManager: true, clipboardHistory: true,
      ergonomics: true, desktops: true, desktopsCurrent: 'Desktop 1', menuCpu: true, menuGpu: true, menuRam: true, menuNetwork: true,
      speechToTextShortcut: 'Right Option', hasBattery: true, hudPosition: 'bottom_center'
    };
    window.__TAURI__ = { core: { invoke: async (command) => {
      if (command === 'quick_controls_status') return { ...state };
      if (command.startsWith('dictation_') && command.endsWith('_permission')) return { permission: 'granted' };
      throw new Error(`Unexpected command: ${command}`);
    } } };
  });
  await page.setViewportSize(panel);
  await page.goto('/quick-controls.html');

  await expect(page.getByRole('heading', { name: 'Quick controls' })).toBeVisible();
  // No counted buttons: Pause all, Record and All settings are links; switches and chips are checkboxes.
  await expect(page.getByRole('button')).toHaveCount(0);
  await expect(page.getByRole('link', { name: 'Pause all for 1 hour' })).toBeVisible();
  await expect(page.getByRole('link', { name: 'Start a meeting recording' })).toHaveText('Record');
  await expect(page.getByRole('link', { name: 'All settings ↗' })).toBeVisible();
  await expect(page.getByRole('combobox', { name: 'Where Speech Coach shows' })).toHaveValue('bottom_center');

  const groups = await page.locator('.quick-group').evaluateAll(sections => sections.map(section => ({
    heading: section.querySelector('h2').textContent,
    tools: [...section.querySelectorAll('[data-tool]')].map(row => row.dataset.tool),
  })));
  expect(groups).toEqual([
    { heading: 'Speech', tools: ['speechToText', 'speechCoach', 'listenIn', 'meetingRecorder'] },
    { heading: 'Desktop', tools: ['windowManager', 'clipboardHistory', 'ergonomics', 'desktops'] },
    { heading: 'Show in the menu bar', tools: ['menuCpu', 'menuGpu', 'menuTemperature', 'menuRam', 'menuStorage', 'menuNetwork', 'menuBluetooth', 'menuBattery'] },
  ]);

  // Rows are at least 38 px, the prototype's size.
  const rowHeights = await page.locator('.quick-control-row:not(.quick-stat-tile)').evaluateAll(rows => rows.map(row => Math.round(row.getBoundingClientRect().height)));
  expect(rowHeights).toHaveLength(8);
  expect(rowHeights.every(height => height >= 38 && height <= 44)).toBe(true);

  // Subtitles only where they say something: the shortcut, the practice mode, the current desktop. Never "Enabled".
  await expect(page.locator('[data-tool="speechToText"] [data-state]')).toHaveText('hold Right ⌥');
  await expect(page.locator('[data-tool="listenIn"] [data-state]')).toHaveText('practice on your own');
  await expect(page.locator('[data-tool="desktops"] [data-state]')).toHaveText('Desktop 1');
  await expect(page.locator('[data-tool="speechCoach"] [data-state]')).toHaveText('tips at');
  for (const tool of ['windowManager', 'clipboardHistory', 'ergonomics', 'meetingRecorder']) {
    await expect(page.locator(`[data-tool="${tool}"] [data-state]`)).toHaveText('');
  }
  await expect(page.getByText('Enabled', { exact: true })).toHaveCount(0);

  // Menu-bar chips carry a visible label under the icon, four across.
  const chips = await page.locator('.quick-stat-tile').evaluateAll(nodes => nodes.map(node => {
    const box = node.getBoundingClientRect();
    return { x: Math.round(box.x), label: node.querySelector('.quick-chip-name').textContent, labelWidth: node.querySelector('.quick-chip-name').getBoundingClientRect().width };
  }));
  expect(chips.map(chip => chip.label)).toEqual(['CPU', 'GPU', 'Temp', 'RAM', 'Disk', 'Network', 'Bluetooth', 'Battery']);
  expect(chips.every(chip => chip.labelWidth > 10)).toBe(true);
  expect(new Set(chips.map(chip => chip.x)).size).toBe(4);
  for (const name of ['CPU', 'GPU', 'Temperature', 'RAM', 'Storage', 'Network', 'Battery', 'Bluetooth']) {
    await expect(page.getByRole('checkbox', { name: `Show ${name} in the menu bar` })).toBeVisible();
  }
  await expect(page.locator('[data-tool="menuCpu"]')).toHaveAttribute('data-enabled', 'true');
  await expect(page.locator('[data-tool="menuStorage"]')).toHaveAttribute('data-enabled', 'false');

  // 300 px wide and at most 660 px tall, with nothing to scroll.
  const card = await page.locator('#quick-controls').evaluate(element => {
    const box = element.getBoundingClientRect();
    return { width: Math.round(box.width), height: Math.round(box.height), scrolls: element.scrollHeight - element.clientHeight };
  });
  expect(card.width).toBe(300);
  expect(card.height).toBeLessThanOrEqual(660);
  expect(card.scrolls).toBeLessThanOrEqual(0);

  for (const row of await page.locator('.quick-control-row').all()) {
    await expect(row).toHaveAttribute('title', /.+/);
    await expect(row.locator('.quick-control-icon :is(.fa-solid, svg)')).toHaveCount(1);
    const control = row.locator('input[type="checkbox"], a.quick-link');
    const descriptionId = await control.getAttribute('aria-describedby');
    expect(descriptionId).toBeTruthy();
    await expect(page.locator(`#${descriptionId}`)).toHaveText(/.+/);
  }
  if (shots) {
    await page.waitForTimeout(400); // let the switches finish sliding before the picture
    await page.screenshot({ path: `${shots}/quick-controls-after.png` });
  }
});

test('Menu bar chips switch one at a time through the app', async ({ page }) => {
  await page.addInitScript(() => {
    const state = {
      speechCoach: false, listenIn: false, speechToText: false, windowManager: false, ergonomics: false,
      meetingRecorder: false, menuCpu: false, menuRam: true, menuStorage: false, menuNetwork: false,
      hudPosition: 'top_center'
    };
    window.__quickControlCalls = [];
    window.__TAURI__ = { core: { invoke: async (command, args = {}) => {
      if (command === 'quick_controls_status') return { ...state };
      if (command === 'quick_controls_set_tool') {
        window.__quickControlCalls.push(args);
        state[args.tool] = args.enabled;
        return { ...state };
      }
      throw new Error(`Unexpected command: ${command}`);
    } } };
  });
  await page.goto('/quick-controls.html');
  const cpu = page.getByRole('checkbox', { name: 'Show CPU in the menu bar' });
  const ram = page.getByRole('checkbox', { name: 'Show RAM in the menu bar' });
  await expect(ram).toBeChecked();
  await expect(cpu).not.toBeChecked();
  await expect(page.locator('[data-tool="menuRam"] [data-state]')).toHaveText('In menu bar');
  await expect(page.locator('[data-tool="menuCpu"] [data-state]')).toHaveText('Off');
  await cpu.check();
  await expect(cpu).toBeChecked();
  await expect(page.getByText('CPU in the menu bar is on.')).toBeVisible();
  await ram.uncheck();
  await expect(ram).not.toBeChecked();
  expect(await page.evaluate(() => window.__quickControlCalls)).toEqual([
    { tool: 'menuCpu', enabled: true },
    { tool: 'menuRam', enabled: false }
  ]);
  await expect(page.getByRole('button')).toHaveCount(0);
});

test('GPU, Temperature, Battery and Bluetooth each have their own menu bar chip', async ({ page }) => {
  await page.addInitScript(() => {
    const state = { menuCpu: true, menuGpu: false, menuTemperature: false, menuBattery: false, menuBluetooth: true, hudPosition: 'top_center' };
    window.__quickControlCalls = [];
    window.__TAURI__ = { core: { invoke: async (command, args = {}) => {
      if (command === 'quick_controls_status') return { ...state };
      if (command === 'quick_controls_set_tool') { window.__quickControlCalls.push(args); state[args.tool] = args.enabled; return { ...state }; }
      throw new Error(`Unexpected command: ${command}`);
    } } };
  });
  await page.goto('/quick-controls.html');
  const bluetooth = page.getByRole('checkbox', { name: 'Show Bluetooth in the menu bar' });
  await expect(bluetooth).toBeChecked();
  await expect(page.getByRole('checkbox', { name: 'Show GPU in the menu bar' })).not.toBeChecked();
  await expect(page.locator('[data-tool="menuTemperature"] [data-state]')).toHaveText('Off');
  await bluetooth.uncheck();
  await page.getByRole('checkbox', { name: 'Show Temperature in the menu bar' }).check();
  expect(await page.evaluate(() => window.__quickControlCalls)).toEqual([
    { tool: 'menuBluetooth', enabled: false },
    { tool: 'menuTemperature', enabled: true },
  ]);
  await expect(page.getByRole('button')).toHaveCount(0);
});

for (const [label, hasBattery, shown] of [['a desktop Mac', false, false], ['a laptop', true, true], ['an unknown answer', undefined, true]]) {
  test(`the Battery menu bar chip is ${shown ? 'offered' : 'left out'} on ${label}`, async ({ page }) => {
    await page.addInitScript((value) => {
      window.__TAURI__ = { core: { invoke: async (command) => {
        if (command === 'quick_controls_status') return { menuCpu: true, menuBattery: false, hasBattery: value, hudPosition: 'top_center' };
        throw new Error(`Unexpected command: ${command}`);
      } } };
    }, hasBattery);
    await page.goto('/quick-controls.html');
    await expect(page.getByRole('checkbox', { name: 'Show CPU in the menu bar' })).toBeChecked();
    await expect(page.getByRole('checkbox', { name: 'Show Battery in the menu bar' })).toHaveCount(shown ? 1 : 0);
    await expect(page.locator('[data-tool="menuBattery"]')).toBeVisible({ visible: shown });
    await expect(page.getByRole('button')).toHaveCount(0);
  });
}

test('Clipboard history switch pauses and resumes saving through the app, with no "Enabled" subtitle', async ({ page }) => {
  await page.addInitScript(() => {
    const state = { clipboardHistory: true, hudPosition: 'top_center' };
    window.__quickControlCalls = [];
    window.__TAURI__ = { core: { invoke: async (command, args = {}) => {
      if (command === 'quick_controls_status') return { ...state };
      if (command === 'quick_controls_set_tool') {
        window.__quickControlCalls.push(args);
        state[args.tool] = args.enabled;
        return { ...state };
      }
      throw new Error(`Unexpected command: ${command}`);
    } } };
  });
  await page.goto('/quick-controls.html');
  const history = page.getByRole('checkbox', { name: 'Enable Clipboard history' });
  await expect(history).toBeChecked();
  await expect(page.locator('[data-tool="clipboardHistory"]')).toHaveAttribute('data-enabled', 'true');
  await expect(page.locator('[data-tool="clipboardHistory"] [data-state]')).toHaveText('');
  await history.uncheck();
  await expect(history).not.toBeChecked();
  await expect(page.locator('[data-tool="clipboardHistory"] [data-state]')).toHaveText('');
  await expect(page.getByText('Clipboard history disabled.')).toBeVisible();
  expect(await page.evaluate(() => window.__quickControlCalls)).toEqual([{ tool: 'clipboardHistory', enabled: false }]);
});

test('a switch whose access is missing says what it needs and asks for it when turned on', async ({ page }) => {
  await page.addInitScript(() => {
    const state = { windowManager: false, speechToText: false, hudPosition: 'top_center' };
    window.__accessCalls = [];
    window.__TAURI__ = { core: { invoke: async (command, args = {}) => {
      window.__accessCalls.push(command);
      if (command === 'quick_controls_status') return { ...state };
      if (command === 'dictation_accessibility_permission') return { permission: 'denied' };
      if (command === 'dictation_microphone_permission') return { permission: 'granted' };
      if (command === 'dictation_request_accessibility_permission') return { permission: 'denied' };
      if (command === 'quick_controls_set_tool') { state[args.tool] = args.enabled; return { ...state }; }
      throw new Error(`Unexpected command: ${command}`);
    } } };
  });
  await page.goto('/quick-controls.html');
  await expect(page.locator('[data-tool="windowManager"] [data-state]')).toHaveText('Needs App control · tap to allow');
  await expect(page.locator('[data-tool="speechToText"] [data-state]')).toHaveText('');
  await page.getByRole('checkbox', { name: 'Enable Window Manager' }).check();
  expect(await page.evaluate(() => window.__accessCalls)).toContain('dictation_request_accessibility_permission');
});

test('a switch that cannot turn on says why under its own name, and a second tap opens the missing part', async ({ page }) => {
  await page.addInitScript(() => {
    window.__opened = [];
    window.__TAURI__ = { core: { invoke: async (command, args = {}) => {
      if (command === 'quick_controls_status') return { hudPosition: 'top_center' };
      if (command.endsWith('_permission')) return { permission: 'granted' };
      if (command === 'quick_controls_open_setting') { window.__opened.push(args.settingId); return null; }
      if (command === 'quick_controls_set_tool') throw { speechToText: 'Prepare the local speech model before enabling the Left Option shortcut', meetingRecorder: 'Prepare the local speech model before recording a meeting', listenIn: 'Connect a microphone before enabling Speech Coach' }[args.tool] || 'The shortcut is used by another app.';
      throw new Error(`Unexpected command: ${command}`);
    } } };
  });
  await page.goto('/quick-controls.html');
  const said = tool => page.locator(`[data-tool="${tool}"] [data-state]`), status = page.locator('#quick-control-status');
  const speech = page.locator('[data-tool="speechToText"] input');
  await speech.click({ force: true });
  await expect(said('speechToText')).toHaveText('No speech model · tap to add');
  expect(await said('speechToText').evaluate(x => x.scrollWidth <= x.clientWidth)).toBe(true);
  await expect(status).toHaveText('');
  await expect(speech).not.toBeChecked();
  await speech.click({ force: true });
  await expect.poll(() => page.evaluate(() => window.__opened)).toEqual(['dictation.model']);
  await expect(speech).not.toBeChecked();
  await expect(said('speechToText')).toHaveText('');
  await page.locator('[data-tool="listenIn"] input').click({ force: true });
  await expect(said('listenIn')).toHaveText('Connect a microphone first');
  await page.locator('#quick-meeting-record').click();
  await expect(said('meetingRecorder')).toHaveText('No speech model · tap to add');
  await page.locator('[data-tool="windowManager"] input').click({ force: true });
  await expect(status).toHaveText('The shortcut is used by another app.');
});

test('Listen In starts solo practice and stays synced with Speech Coach', async ({ page }) => {
  await page.addInitScript(() => {
    const state = { speechCoach: false, listenIn: false, speechToText: false, windowManager: false, ergonomics: false, meetingRecorder: false, hudPosition: 'top_center' };
    window.__quickControlCalls = [];
    window.__TAURI__ = { core: { invoke: async (command, args = {}) => {
      if (command === 'quick_controls_status') return { ...state };
      if (command === 'quick_controls_set_tool') {
        window.__quickControlCalls.push({ command, args });
        if (args.tool === 'listenIn') { state.listenIn = args.enabled; state.speechCoach = args.enabled; }
        return { ...state };
      }
      throw new Error(`Unexpected command: ${command}`);
    } } };
  });
  await page.goto('/quick-controls.html');
  const listenIn = page.getByRole('checkbox', { name: 'Start or stop Listen In solo practice' });
  await expect(listenIn).toBeVisible();
  await listenIn.check();
  await expect(listenIn).toBeChecked();
  await expect(page.getByRole('checkbox', { name: 'Enable Speech Coach' })).toBeChecked();
  await expect(page.locator('[data-tool="listenIn"] [data-state]')).toHaveText('listening to your practice');
  await expect(page.getByText('Listen In is on. Speak naturally; coaching stays on this Mac.')).toBeVisible();
  await listenIn.uncheck();
  await expect(listenIn).not.toBeChecked();
  await expect(page.getByRole('checkbox', { name: 'Enable Speech Coach' })).not.toBeChecked();
  expect(await page.evaluate(() => window.__quickControlCalls)).toEqual([
    { command: 'quick_controls_set_tool', args: { tool: 'listenIn', enabled: true } },
    { command: 'quick_controls_set_tool', args: { tool: 'listenIn', enabled: false } }
  ]);
});

test('Meeting Recorder is a Record link that starts and stops a recording', async ({ page }) => {
  await page.addInitScript(() => {
    const state = { meetingRecorder: false, hudPosition: 'top_center' };
    window.__quickControlCalls = [];
    window.__TAURI__ = { core: { invoke: async (command, args = {}) => {
      if (command === 'quick_controls_status') return { ...state };
      if (command.startsWith('dictation_') && command.endsWith('_permission')) return { permission: 'granted' };
      if (command === 'quick_controls_set_tool') { window.__quickControlCalls.push(args); state[args.tool] = args.enabled; return { ...state }; }
      throw new Error(`Unexpected command: ${command}`);
    } } };
  });
  await page.goto('/quick-controls.html');
  const row = page.locator('[data-tool="meetingRecorder"]');
  await expect(row.locator('input')).toHaveCount(0);
  await page.getByRole('link', { name: 'Start a meeting recording' }).click();
  await expect(row.locator('[data-state]')).toHaveText('Recording');
  await expect(page.getByRole('link', { name: 'Stop the meeting recording' })).toHaveText('Stop');
  await expect(page.getByText('Meeting recording has started on this Mac.')).toBeVisible();
  await page.getByRole('link', { name: 'Stop the meeting recording' }).click();
  await expect(page.getByRole('link', { name: 'Start a meeting recording' })).toHaveText('Record');
  expect(await page.evaluate(() => window.__quickControlCalls)).toEqual([
    { tool: 'meetingRecorder', enabled: true },
    { tool: 'meetingRecorder', enabled: false },
  ]);
  await expect(page.getByRole('button')).toHaveCount(0);
});

test('"Needs Microphone · tap to allow" is readable in full under the name (owner, 2026-12-20)', async ({ page }) => {
  await page.goto('/quick-controls.html');
  for (const tool of ['speechToText', 'windowManager']) {
    const state = page.locator(`[data-tool="${tool}"] small[data-state]`);
    await state.evaluate(node => { node.textContent = 'Needs App control · tap to allow'; });
    expect(await state.evaluate(node => node.scrollWidth - node.clientWidth), tool).toBeLessThanOrEqual(0);
    const name = await page.locator(`[data-tool="${tool}"] strong`).boundingBox();
    expect((await state.boundingBox()).y, tool).toBeGreaterThanOrEqual(name.y + name.height - 1);
  }
});

test('a long current desktop name stays on one line and does not scroll the panel', async ({ page }) => {
  const name = 'AbcdefghijklmnopqrstuvwxyzABCDEF'; // 32 ASCII letters
  await page.setViewportSize(panel);
  await page.addInitScript((desktopName) => {
    const state = { desktops: true, desktopsCurrent: desktopName, hudPosition: 'top_center' };
    window.__TAURI__ = { core: { invoke: async (command) => {
      if (command === 'quick_controls_status') return { ...state };
      throw new Error(`Unexpected command: ${command}`);
    } } };
  }, name);
  await page.goto('/quick-controls.html');
  const row = page.locator('label.quick-control-row[data-tool="desktops"]');
  const state = row.locator('[data-state]');
  await expect(state).toHaveText(name);
  expect(Math.round((await row.boundingBox()).height)).toBeLessThanOrEqual(44);
  const box = await state.boundingBox();
  const line = await state.evaluate(element => {
    const style = getComputedStyle(element);
    return parseFloat(style.lineHeight) || parseFloat(style.fontSize) * 1.2;
  });
  expect(box.height).toBeLessThan(2 * line);
  const scrolls = await page.locator('#quick-controls').evaluate(element => element.scrollHeight - element.clientHeight);
  expect(scrolls).toBeLessThanOrEqual(0);
  await expect(page.getByRole('button')).toHaveCount(0);
});

test('Desktops switch toggles through the app and follows the status poll', async ({ page }) => {
  await page.addInitScript(() => {
    const state = { desktops: false, desktopsCurrent: null, hudPosition: 'top_center' };
    window.__quickState = state;
    window.__quickControlCalls = [];
    window.__TAURI__ = {
      core: { invoke: async (command, args = {}) => {
        if (command === 'quick_controls_status') return { ...state };
        if (command === 'quick_controls_set_tool') {
          window.__quickControlCalls.push(args);
          state[args.tool] = args.enabled;
          if (args.tool === 'desktops') state.desktopsCurrent = args.enabled ? 'Writing' : null;
          return { ...state };
        }
        throw new Error(`Unexpected command: ${command}`);
      } },
    };
  });
  await page.goto('/quick-controls.html');
  const desktops = page.getByRole('checkbox', { name: 'Show Desktops in the menu bar' });
  const row = page.locator('label.quick-control-row[data-tool="desktops"]');
  await expect(row).toBeVisible();
  await expect(row.locator('[data-state]')).toHaveText('');
  await expect(desktops).not.toBeChecked();
  await desktops.check();
  await expect(desktops).toBeChecked();
  await expect(row.locator('[data-state]')).toHaveText('Writing');
  await expect(page.getByText('Desktops enabled.')).toBeVisible();
  // The status poll moves the row to the current desktop and leaves the switch where the user set it.
  await page.evaluate(() => { window.__quickState.desktopsCurrent = 'Design'; });
  await expect(row.locator('[data-state]')).toHaveText('Design', { timeout: 5000 });
  await expect(desktops).toBeChecked();
  // A hidden panel does not poll; it refreshes when it is shown again.
  await page.evaluate(() => {
    window.__quickState.desktopsCurrent = 'Mail';
    Object.defineProperty(document, 'hidden', { configurable: true, get: () => true });
  });
  await page.waitForTimeout(2500);
  await expect(row.locator('[data-state]')).toHaveText('Design');
  await page.evaluate(() => {
    Object.defineProperty(document, 'hidden', { configurable: true, get: () => false });
    document.dispatchEvent(new Event('visibilitychange'));
  });
  await expect(row.locator('[data-state]')).toHaveText('Mail');
  await desktops.uncheck();
  await expect(row.locator('[data-state]')).toHaveText('');
  expect(await page.evaluate(() => window.__quickControlCalls)).toEqual([
    { tool: 'desktops', enabled: true },
    { tool: 'desktops', enabled: false },
  ]);
  await expect(page.getByRole('button')).toHaveCount(0);
});

test('Pause all for 1 hour turns everything off, says until when, and Resume now brings it back', async ({ page }) => {
  await page.addInitScript(() => {
    const on = { desktops: true, desktopsCurrent: 'Design', menuCpu: true, clipboardHistory: true };
    const state = { ...on, hudPosition: 'top_center', pausedUntil: null };
    window.__calls = [];
    window.__TAURI__ = { core: { invoke: async (command) => {
      if (command === 'quick_controls_status') return { ...state };
      if (command.startsWith('dictation_') && command.endsWith('_permission')) return { permission: 'granted' };
      if (command === 'quick_controls_pause_all') {
        window.__calls.push(command);
        Object.assign(state, { desktops: false, desktopsCurrent: null, menuCpu: false, clipboardHistory: false, pausedUntil: Date.now() + 3600000 });
        return { ...state };
      }
      if (command === 'quick_controls_resume_all') {
        window.__calls.push(command);
        Object.assign(state, on, { pausedUntil: null });
        return { ...state };
      }
      throw new Error(`Unexpected command: ${command}`);
    } } };
  });
  await page.setViewportSize(panel);
  await page.goto('/quick-controls.html');
  const desktops = page.getByRole('checkbox', { name: 'Show Desktops in the menu bar' });
  await expect(desktops).toBeChecked();
  await expect(page.locator('#quick-pause-note')).toBeHidden();
  await page.getByRole('link', { name: 'Pause all for 1 hour' }).click();
  await expect(desktops).not.toBeChecked();
  await expect(page.getByRole('checkbox', { name: 'Show CPU in the menu bar' })).not.toBeChecked();
  await expect(page.locator('#quick-pause-note')).toBeVisible();
  await expect(page.locator('#quick-pause-note')).toHaveText(/^Paused until .+ · back on by itself$/);
  await expect(page.getByRole('link', { name: 'Resume now' })).toBeVisible();
  await expect(page.getByRole('button')).toHaveCount(0);
  const scrolls = await page.locator('#quick-controls').evaluate(element => element.scrollHeight - element.clientHeight);
  expect(scrolls).toBeLessThanOrEqual(0);
  if (shots) {
    await page.waitForTimeout(400); // let the switches finish sliding before the picture
    await page.screenshot({ path: `${shots}/quick-controls-paused.png` });
  }
  await page.getByRole('link', { name: 'Resume now' }).click();
  await expect(desktops).toBeChecked();
  await expect(page.locator('[data-tool="desktops"] [data-state]')).toHaveText('Design');
  await expect(page.getByRole('link', { name: 'Pause all for 1 hour' })).toBeVisible();
  expect(await page.evaluate(() => window.__calls)).toEqual(['quick_controls_pause_all', 'quick_controls_resume_all']);
});

test('All settings opens the main window on Settings through the app', async ({ page }) => {
  await page.addInitScript(() => {
    window.__calls = [];
    window.__TAURI__ = { core: { invoke: async (command) => {
      window.__calls.push(command);
      if (command === 'quick_controls_status') return { hudPosition: 'top_center' };
      if (command.startsWith('dictation_')) return { permission: 'granted' };
      if (command === 'quick_controls_open_settings') return null;
      throw new Error(`Unexpected command: ${command}`);
    } } };
  });
  await page.goto('/quick-controls.html');
  await page.getByRole('link', { name: 'All settings ↗' }).click();
  await expect.poll(() => page.evaluate(() => window.__calls.includes('quick_controls_open_settings'))).toBe(true);
});

test('Quick controls wears the new look: the system font, the accent, filled tiles for tools that are on, stroke icons, drawn switches, no Font Awesome (Phase H)', async ({ page }) => {
  await page.addInitScript(() => {
    window.__TAURI__ = { core: { invoke: async (command) => {
      if (command === 'quick_controls_status') return { speechToText: true, clipboardHistory: false, menuCpu: true, hasBattery: true, hudPosition: 'top_center' };
      if (command.startsWith('dictation_') && command.endsWith('_permission')) return { permission: 'granted' };
      throw new Error(`Unexpected command: ${command}`);
    } } };
  });
  await page.setViewportSize(panel);
  await page.goto('/quick-controls.html');
  await expect(page.locator('[data-tool="speechToText"]')).toHaveAttribute('data-enabled', 'true');
  await expect(page.locator('link[href*="fontawesome"], [class*="fa-"]')).toHaveCount(0);
  await page.waitForTimeout(350); // tiles and switches fade to the accent
  const look = await page.evaluate(() => {
    const css = getComputedStyle(document.documentElement);
    return {
      font: getComputedStyle(document.body).fontFamily,
      accent: css.getPropertyValue('--accent').trim(),
      icons: [...document.querySelectorAll('.quick-control-icon')].every(node => node.querySelector('svg.i') && getComputedStyle(node.querySelector('svg.i')).fill === 'none'),
      on: getComputedStyle(document.querySelector('[data-tool="speechToText"] .sw')).backgroundColor,
      off: getComputedStyle(document.querySelector('[data-tool="clipboardHistory"] .sw')).backgroundColor,
      tile: getComputedStyle(document.querySelector('[data-tool="speechToText"] .quick-control-icon')).backgroundColor,
      app: !!document.querySelector('.quick-header svg.quick-app'),
    };
  });
  expect(look.font).toMatch(/^-apple-system/);
  expect(look.accent).toMatch(/^#(4f46e5|635bf0)$/);
  expect(look.tile).toBe(look.on);
  expect(look.icons).toBe(true);
  expect(look.app).toBe(true);
  expect(look.on).not.toBe(look.off);
  // Where Speech Coach shows is set in its own row; the footer holds All settings alone (owner, 2026-12-21).
  await expect(page.locator('[data-tool="speechCoach"]').getByRole('combobox', { name: 'Where Speech Coach shows' })).toBeVisible();
  await expect(page.locator('.quick-footer').getByRole('link', { name: 'All settings ↗' })).toBeVisible();
  await expect(page.getByRole('button')).toHaveCount(0);
});
