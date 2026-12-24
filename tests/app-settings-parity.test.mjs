import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import { buildBundle, settingsRows, startRendered, textOf, tick } from './helpers/app-rendered-page.mjs';

// What the 1.0.190 Settings tests held (agent-settings-ui, global-tools-settings, settings-index), asked of the new
// Settings: the real bundle is started and its own code searches the settings list, draws the panes and opens a row.
// Ledger: docs/parity/test-migration/node-shell-settings-security.md.
const js = await buildBundle();
const NAMES = ['st', 'SET', 'SPECS', 'BESPOKE', 'SR', 'setLic', 'setSearch', 'palRender', 'palAll', 'renderSettings', 'OfficeKitSettingsIndex'];
const plain = v => JSON.parse(JSON.stringify(v));

// The started page, once the licence has settled: with no shell to ask, nothing is gated ('none').
async function settingsPage() {
  const page = startRendered(js, NAMES);
  await tick();
  return page;
}

test('settings search finds a setting by its label, its extra words and its help; every typed word must match', async () => {
  const { app } = await settingsPage();
  const first = q => app.setSearch(q)[0]?.id;
  assert.equal(first('trim'), 'clipboard.trim');
  assert.equal(first('whitespace'), 'clipboard.trim');
  assert.equal(first('dark mode'), 'general.theme');
  assert.equal(first('crash'), 'general.crash-restart');
  assert.equal(app.setSearch('trim zebra').length, 0);
  assert.equal(app.setSearch('   ').length, 0);
  assert.equal(app.setSearch('').length, 0);
});

test('every setting in the list belongs to a pane the new Settings has, so search drops none', async () => {
  const { app } = await settingsPage();
  const index = app.OfficeKitSettingsIndex, panes = Object.keys(app.SET);
  assert.ok(index.settings.length > 100);
  for (const id of Object.keys(index.categories)) assert.ok(panes.includes(id), `Settings has no ${id} pane`);
  for (const entry of index.settings) {
    assert.ok(app.setSearch(entry.label).some(found => found.id === entry.id), `${entry.id} is not found by its own label`);
  }
});

// ⌘K asks the API for tools first (tests/app-search-parity.test.mjs); here its answer is in, with no tools.
async function paletteFor(q, options) {
  const page = await settingsPage();
  page.el('#pin').value = q;
  Object.assign(page.app.SR, { q, tools: [], down: false });
  page.app.palAll = !!(options && options.all);
  page.app.palRender();
  return { ...page, html: page.el('#presults').innerHTML };
}

test('⌘K lists Mac features apart from settings: features first, then at most four settings and "Show all N settings"', async () => {
  const { app, html } = await paletteFor('clipboard');
  const found = app.setSearch('clipboard').length;
  assert.ok(found > 4);
  assert.ok(html.indexOf('>Mac features<') >= 0 && html.indexOf('>Mac features<') < html.indexOf('>Settings<'));
  const features = html.slice(html.indexOf('>Mac features<'), html.indexOf('>Settings<'));
  assert.match(features, /<b>Clipboard &amp; snippets<\/b>/);
  const settings = html.slice(html.indexOf('>Settings<'));
  assert.equal((settings.match(/<span>Settings › /g) || []).length, 4);
  assert.match(settings, new RegExp(`<b>Show all ${found} settings</b>`));
  assert.match((await paletteFor('window')).html, /Mac features<\/div><button[^>]*>[\s\S]*?<b>Windows &amp; desktops<\/b>/);

  const all = (await paletteFor('clipboard', { all: true })).html;
  assert.equal((all.match(/<span>Settings › /g) || []).length, found);
  assert.doesNotMatch(all, /Show all/);
});

test('a setting row in ⌘K shows its label as text and names the pane it is in', async () => {
  const page = await settingsPage();
  page.app.OfficeKitSettingsIndex.settings.push({ id: 'general.x', category: 'general', label: '<img src=x onerror=alert(1)> "zq"', help: 'help', keywords: ['zqzq'], selector: '#x' });
  page.el('#pin').value = 'zqzq';
  Object.assign(page.app.SR, { q: 'zqzq', tools: [], down: false });
  page.app.palRender();
  const html = page.el('#presults').innerHTML;
  assert.match(html, /<b>&lt;img src=x onerror=alert\(1\)&gt; &quot;zq&quot;<\/b><span>Settings › General<\/span>/);
  assert.doesNotMatch(html, /<img/);
});

test('opening a setting by id goes to its pane and to its row; an id the list does not know opens nothing', async () => {
  const { page, app, el } = await settingsPage();
  let drawn = [];
  // The rows are read from the pane as it stands when the app looks for one (a pane redraws once its values are read).
  page.document.querySelectorAll = sel => {
    if (/\.srow/.test(sel)) { drawn = settingsRows(el('#v-settings').innerHTML); return drawn.filter(r => r.kind === 'row'); }
    return /\.scard > h2/.test(sel) ? drawn.filter(r => r.kind === 'head') : [];
  };
  app.st.view = 'tools';
  assert.equal(page.OfficeKitSettingsOpen('no.such-setting'), false);
  assert.equal(page.OfficeKitSettingsOpen('../general'), false);
  assert.equal(app.st.view, 'tools', 'nothing was opened');
  assert.equal(el('#v-settings').innerHTML, '');

  // An activated Mac: a pane reads its values and then draws its rows (Storage draws none before that). With no shell
  // to answer here each read fails and the pane draws its defaults. The other panes need the shell's answers.
  app.setLic('active', true);
  const entries = app.OfficeKitSettingsIndex.settings.filter(e => ['storage', 'permissions', 'launcher', 'dictation'].includes(e.category));
  assert.ok(entries.length > 40);
  for (const entry of entries) {
    app.renderSettings(entry.category);
    app.st.view = 'settings';
    await tick();
    drawn = [];
    assert.equal(page.OfficeKitSettingsOpen(entry.id), true, entry.id);
    await tick();
    await tick();
    assert.equal(app.st.sset, entry.category, entry.id);
    assert.equal(drawn.filter(r => r.scrolled).length, 1, `${entry.id} (${entry.label}) is not shown at one row of Settings › ${entry.category}`);
  }
});

test('Global Launcher in the catalogue opens Settings › Launcher, as 1.0.190 did', async () => {
  const { app, el } = await settingsPage();
  const spec = app.SPECS.global_launcher;
  assert.equal(typeof app.BESPOKE[spec.custom], 'function');
  app.BESPOKE[spec.custom]();
  assert.equal(app.st.sset, 'launcher');
  assert.match(el('#v-settings').innerHTML, /<h1>Launcher<\/h1>/);
});

// Settings › AI agents on an activated Mac: the shell's answers, as 1.0.190 read them.
async function agentsPane({ lic = 'active', targets } = {}) {
  const page = await settingsPage(), calls = [];
  const answers = {
    agent_helper_status: { available: true, path: "/Applications/OfficeKit.app/Contents/Resources/binaries/officekit-media" },
    agent_settings_read: { settings: { version: 1, tools: ['pdf', 'calc'] }, defaults: { allowed_dirs: ['/Users/me/Documents', '/Users/me/Downloads'], output_dir: '/Users/me/OfficeKit' } },
    agent_skill_status: { targets: targets || [{ id: 'claude-code', label: 'Claude Code', path: '~/.claude/skills/officekit', present: true, state: 'not-installed' }] },
  };
  page.page.__TAURI__ = { core: { invoke: async command => { calls.push(command); if (!(command in answers)) throw new Error(`no ${command}`); return answers[command]; } } };
  page.app.setLic(lic, true);
  page.app.renderSettings('agents');
  page.app.st.view = 'settings';
  for (let i = 0; i < 6; i++) await tick();
  const html = page.el('#v-settings').innerHTML;
  return { ...page, calls, html, pane: html.slice(html.indexOf('<h1>AI agents</h1>')) };
}

test('AI agents: the skill comes before MCP, six tool groups, four apps, and the privacy note names what is never shared', async () => {
  const { pane } = await agentsPane();
  assert.ok(pane.indexOf('Agent skill') > 0 && pane.indexOf('Agent skill') < pane.indexOf('Connect through MCP'));
  assert.match(pane, /Agent skill <span class="chip-ok">Recommended<\/span>/);
  assert.deepEqual([...pane.matchAll(/data-sk="ag\.group" data-tog="1" data-v="([a-z]+)"/g)].map(m => m[1]), ['pdf', 'image', 'calc', 'privacy', 'dev', 'system']);
  assert.deepEqual([...pane.matchAll(/role="switch" aria-checked="(true|false)"[^>]*data-sk="ag\.group"/g)].map(m => m[1]), ['true', 'false', 'true', 'false', 'false', 'false'], 'the saved groups are the ones switched on');
  assert.deepEqual([...pane.matchAll(/<button role="tab"[^>]*data-mcp="([^"]+)"/g)].map(m => m[1]), ['Claude Code', 'Claude Desktop', 'Cursor', 'Codex']);
  assert.match(pane, /Clipboard history, snippets, dictation and transcripts are never shared with agents/);
  assert.doesNotMatch(pane, /password generator|passphrase/i);
  assert.match(pane, /<p class="snote" role="status">Changes apply the next time the agent app starts\.<\/p>/);
  assert.match(textOf(pane), /claude mcp add officekit -- '\/Applications\/OfficeKit\.app\/Contents\/Resources\/binaries\/officekit-media' --agent-mcp/);
  assert.match(textOf(pane), /Documents, Downloads \(default\)/);
});

test('AI agents: a name or path the shell reports is shown as text', async () => {
  const hostile = '"><img src=x onerror=alert(1)>';
  const { pane } = await agentsPane({ targets: [{ id: 'x"y', label: hostile, path: hostile, present: true, state: 'outdated' }] });
  assert.doesNotMatch(pane, /<img/);
  assert.match(pane, /aria-label="&quot;&gt;&lt;img src=x onerror=alert\(1\)&gt;"/);
  assert.match(pane, /data-v="x&quot;y"/);
});

test('AI agents without a licence: nothing about this Mac is read or shown, and the way to activate is offered', async () => {
  const { pane, calls } = await agentsPane({ lic: 'locked' });
  assert.deepEqual(calls.filter(c => c.startsWith('agent_')), []);
  assert.match(pane, /Read and changed once OfficeKit is activated\./);
  assert.match(pane, /<a class="link acc" data-act="activate">Activate<\/a>/);
  assert.doesNotMatch(pane, /data-sk="ag\./);
  assert.doesNotMatch(pane, /officekit-media/);
});

test('clipboard pause and panel choices are the values the clipboard store accepts, in 1.0.190\'s order', () => {
  const wire = fs.readFileSync(new URL('../ui/wire/settings.js', import.meta.url), 'utf8');
  const list = name => vm.runInNewContext(new RegExp(`const ${name}=(\\[\\[[^;]*\\]\\]);`).exec(wire)[1]);
  assert.deepEqual(plain(list('PAUSE')).map(o => o[0]), ['off', '15m', '1h', 'until_resume']);
  const panel = plain(list('PANEL')).map(o => o[0]);
  assert.deepEqual([...panel].sort(), ['all', 'images', 'links', 'pinned', 'text']);
  // What the store accepts (src-tauri/src/clipboard_store.rs) is the same two lists.
  const rust = fs.readFileSync(new URL('../src-tauri/src/clipboard_store.rs', import.meta.url), 'utf8');
  assert.match(rust, /"capture_pause must be off, 15m, 1h or until_resume"/);
  assert.deepEqual(JSON.parse(/const PANEL_FILTERS: \[&str; 5\] = (\[[^\]]*\]);/.exec(rust)[1]).sort(), [...panel].sort());
});

test('every Settings pane shows at most three buttons before this Mac\'s values are read', async () => {
  const { app, el } = await settingsPage();
  for (const pane of Object.keys(app.SET)) {
    app.renderSettings(pane);
    await tick();
    const html = el('#v-settings').innerHTML, body = html.slice(html.indexOf('</nav>'));
    const counted = (body.match(/<button[^>]*class="[^"]*\bbtn\b/g) || []).length;
    assert.ok(counted <= 3, `Settings › ${pane} shows ${counted} buttons`);
  }
});
