import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const script = fs.readFileSync(path.join(root, 'assets/officekit-agents.js'), 'utf8');
const skill = fs.readFileSync(path.join(root, 'assets/agent-skill/SKILL.md'), 'utf8');

function loadAgents() {
  const window = {};
  vm.runInNewContext(script, { window, document: undefined });
  return window.OfficeKitAgents;
}

// assets/officekit-agents.js is in the app bundle (scripts/build-app-ui.mjs settingsCodeSource) and writes what
// Settings › AI agents shows; the skill template is what the native installer copies. The Settings page itself is in
// tests/app-settings-parity.test.mjs.
test('client configs launch the bundled helper with --agent-mcp', () => {
  const agents = loadAgents();
  const helper = '/Applications/OfficeKit.app/Contents/Resources/binaries/officekit-media';
  assert.equal(agents.clientConfig('claude-code', helper).text, `claude mcp add officekit -- '${helper}' --agent-mcp`);
  for (const client of ['claude-desktop', 'cursor']) {
    const config = JSON.parse(agents.clientConfig(client, helper).text);
    assert.deepEqual(config.mcpServers.officekit, { command: helper, args: ['--agent-mcp'] });
  }
  const toml = agents.clientConfig('codex', helper).text;
  assert.match(toml, /^\[mcp_servers\.officekit\]\ncommand = "\/Applications\/OfficeKit\.app\/.*officekit-media"\nargs = \["--agent-mcp"\]$/);
  assert.throws(() => agents.clientConfig('vim', helper), /Unknown agent app/);
});

test('shell quoting survives apostrophes and spaces', () => {
  const agents = loadAgents();
  assert.equal(agents.shellQuote("/Users/o'neil/My Apps/officekit-media"), "'/Users/o'\\''neil/My Apps/officekit-media'");
  assert.match(agents.clientConfig('claude-code', "/a b/o'k").text, /-- '\/a b\/o'\\''k' --agent-mcp$/);
});

test('settings helpers keep unrelated saved values and cap folders', () => {
  const agents = loadAgents();
  assert.deepEqual(Array.from(agents.enabledGroups({ version: 1 })), ['pdf', 'image', 'calc', 'privacy', 'dev', 'system']);
  assert.deepEqual(Array.from(agents.enabledGroups({ version: 1, tools: ['calc', 'clipboard'] })), ['calc']);
  const saved = { version: 1, tools: ['pdf'], allowed_dirs: ['/Users/me/Documents'], output_dir: '/Users/me/Out' };
  assert.deepEqual(JSON.parse(JSON.stringify(agents.withTools(saved, ['system', 'pdf']))),
    { version: 1, tools: ['pdf', 'system'], allowed_dirs: ['/Users/me/Documents'], output_dir: '/Users/me/Out' });
  assert.deepEqual(JSON.parse(JSON.stringify(agents.withTools({ version: 1 }, []))), { version: 1, tools: [] });
  const many = Array.from({ length: 30 }, (_, index) => `/tmp/f${index}`);
  assert.equal(agents.withAllowedDirs(saved, many).allowed_dirs.length, 20);
  assert.deepEqual(Array.from(agents.withAllowedDirs(saved, ['/x']).tools), ['pdf']);
  assert.equal(agents.folderLabel('/Users/me/Downloads/'), 'Downloads');
  assert.equal(agents.folderLabel('C:\\Users\\me\\Desktop'), 'Desktop');
  assert.equal(agents.skillMessage('outdated'), 'Installed, an update is available');
  assert.equal(agents.skillMessage('???'), 'Status unavailable');
});

test('the skill template keeps the placeholder the native installer replaces', () => {
  assert.match(skill, /^---\nname: officekit\n/);
  assert.ok(skill.includes('{{OFFICEKIT_BIN}} call <group> <action>'));
  assert.doesNotMatch(skill, /call dev (password|passphrase)/);
});
