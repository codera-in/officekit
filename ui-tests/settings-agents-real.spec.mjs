import { expect, test } from '@playwright/test';
import { buttonCount } from './catalogue-real.mjs';
import { calls, openSettings, pane, startSettings } from './settings-stub.mjs';

// Settings › AI agents on a stubbed shell (plan 2026-12-20-redesign-phase-f-settings, F-8): the helper, settings and skill
// state from 1.0.190's agent_* commands and its officekit-agents.js helpers, never the prototype's sample.
const NATIVE = {
  agent_helper_status: { available: true, path: '/Applications/OfficeKit.app/Contents/Resources/binaries/officekit-media' },
  agent_settings_read: 'fn:(a,w)=>({ settings: w.__ag, defaults: { allowed_dirs: ["/Users/me/Documents", "/Users/me/Downloads"], output_dir: "/Users/me/OfficeKit Output" } })',
  agent_settings_write: 'fn:(a,w)=>{ if (a.settings.tools.length === 0) throw "Choose at least one group."; w.__ag = a.settings; return a.settings; }',
  agent_skill_status: { targets: [
    { id: 'claude-code', label: 'Claude Code', path: '~/.claude/skills/officekit/SKILL.md', present: true, state: 'outdated' },
    { id: 'codex', label: 'Codex', path: '~/.agents/skills/officekit/SKILL.md', present: false, state: 'not-installed' }] },
  agent_skill_install: { targets: [
    { id: 'claude-code', label: 'Claude Code', path: '~/.claude/skills/officekit/SKILL.md', present: true, state: 'installed' },
    { id: 'codex', label: 'Codex', path: '~/.agents/skills/officekit/SKILL.md', present: false, state: 'not-installed' }] },
  agent_choose_folders: ['/Volumes/Work/Contracts'],
  agent_reveal_output: null,
};
async function start(page, opts = {}) {
  await startSettings(page, { native: NATIVE, ...opts });
  await page.evaluate(() => { window.__ag = { version: 1, tools: ['pdf', 'calc'] }; });
}

test('AI agents shows this Mac\'s skill, helper, groups and folders, and saves each change', async ({ page }) => {
  await start(page);
  await openSettings(page, 'agents');
  const p = pane(page);
  await expect(p.locator('[data-sk="ag.target"][data-v="claude-code"]')).toHaveAttribute('aria-checked', 'true');
  await expect(p.locator('[data-sk="ag.target"][data-v="codex"]')).toHaveAttribute('aria-disabled', 'true');
  await expect(p).toContainText('Installed, an update is available');
  await expect(p).toContainText('Not found on this Mac');
  await expect(p.locator('[data-sk="ag.install"]')).toHaveText('Update skill');
  await expect(p.locator('.mcp')).toHaveText("claude mcp add officekit -- '/Applications/OfficeKit.app/Contents/Resources/binaries/officekit-media' --agent-mcp");
  await expect(p.locator('[data-sk="ag.group"][data-v="pdf"]')).toHaveAttribute('aria-checked', 'true');
  await expect(p.locator('[data-sk="ag.group"][data-v="image"]')).toHaveAttribute('aria-checked', 'false');
  await expect(p).toContainText('Documents, Downloads (default)');
  await expect(p).toContainText('/Users/me/OfficeKit Output');
  await expect(p).not.toContainText('/Users/sam');
  expect(await buttonCount(page)).toBeLessThanOrEqual(3);

  await p.locator('[data-mcp="Codex"]').click();
  await expect(p.locator('.mcp')).toContainText('[mcp_servers.officekit]');
  await p.locator('[data-sk="ag.group"][data-v="image"]').click();
  await expect(p.locator('[data-sk="ag.group"][data-v="image"]')).toHaveAttribute('aria-checked', 'true');
  expect((await calls(page, 'agent_settings_write')).at(-1)).toEqual({ settings: { version: 1, tools: ['pdf', 'image', 'calc'] } });
  await expect(p).toContainText('Saved. Changes apply the next time your agent app starts.');
  await p.locator('[data-sk="ag.folders"]').click();
  await expect(p).toContainText('Contracts');
  expect((await calls(page, 'agent_settings_write')).at(-1).settings.allowed_dirs).toEqual(['/Volumes/Work/Contracts']);
  await p.locator('[data-sk="ag.install"]').click();
  await expect(p).toContainText('Skill installed for Claude Code. It loads it automatically.');
  expect((await calls(page, 'agent_skill_install')).at(-1)).toEqual({ targets: ['claude-code'] });
  await expect(p.locator('[data-sk="ag.install"]')).toHaveCount(0);
});

test('a refused group change says why and keeps the saved groups', async ({ page }) => {
  await start(page);
  await page.evaluate(() => { window.__ag = { version: 1, tools: ['calc'] }; });
  await openSettings(page, 'agents');
  const p = pane(page);
  await p.locator('[data-sk="ag.group"][data-v="calc"]').click();
  await expect(p).toContainText('Choose at least one group.');
  await expect(p.locator('[data-sk="ag.group"][data-v="calc"]')).toHaveAttribute('aria-checked', 'true');
});

test('a locked Mac sends no agent command, shows no sample and names the free tools as the notice does', async ({ page }) => {
  await start(page, { lic: 'locked' });
  await openSettings(page, 'agents');
  const p = pane(page);
  await expect(p).toContainText('Agents can use the free tools now: the calculators, unit converters and most developer tools.');
  await expect(p.locator('[data-sk]')).toHaveCount(0);
  await expect(p).not.toContainText('Agent helper found');
  expect(await page.evaluate(() => window.__calls.map(c => c.command).filter(c => c.startsWith('agent_')))).toEqual([]);
});
