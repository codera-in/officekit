import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

// The "nothing missing" inventory of the 1.0.190 app (docs/parity/prod-inventory.json): every prod tool, setting,
// screen, window, panel, menu item and shortcut, where it lives in the new UI, and whether it is wired yet.
const root = new URL('..', import.meta.url).pathname;
const cache = new Map();
const read = file => { if (!cache.has(file)) cache.set(file, fs.readFileSync(path.join(root, file), 'utf8')); return cache.get(file); };
const inv = JSON.parse(read('docs/parity/prod-inventory.json'));
const byId = new Map(inv.entries.map(e => [e.id, e]));

const KINDS = ['tool', 'setting', 'action', 'screen', 'side-window', 'native-panel', 'shortcut', 'menu-item'];
const STATUSES = ['real', 'sample', 'missing'];
const PHASES = ['A', 'B', 'C', 'D1', 'D2', 'D3', 'D4', 'D5', 'D6', 'E', 'F', 'G', 'H', 'I', 'J'];

// Prod tool ids, read from the registry sources the API serves (engine_comms TOOL_REGISTRY plus the tool_catalog slices).
function registryToolIds() {
  const files = ['officekit/engines/engine_comms.py', ...fs.readdirSync(path.join(root, 'officekit/tool_catalog'))
    .filter(f => f.endsWith('.py') && !f.startsWith('__')).map(f => `officekit/tool_catalog/${f}`)];
  const ids = new Set();
  for (const file of files) {
    let src = read(file);
    if (file.endsWith('engine_comms.py')) src = src.slice(src.indexOf('TOOL_REGISTRY = ['), src.indexOf('\n]\n', src.indexOf('TOOL_REGISTRY = [')));
    for (const m of src.matchAll(/\{\s*"id":\s*"([a-z0-9_]+)"/g)) ids.add(m[1]);
  }
  return ids;
}

const protoSrc = fs.readdirSync(path.join(root, 'ui/proto')).filter(f => f.endsWith('.js')).map(f => read(`ui/proto/${f}`)).join('\n');
const settingsSections = (() => {
  const keys = new Set();
  const sub = protoSrc.match(/const SET_SUB=\{([\s\S]*?)\};/);
  if (sub) for (const m of sub[1].matchAll(/(?:^|,)([a-z]+):'/g)) keys.add(m[1]);
  for (const m of protoSrc.matchAll(/\bSET(?:_SUB)?\.([a-z]+)\s*=/g)) keys.add(m[1]);
  return keys;
})();
const sceneKeys = (() => {
  const keys = new Set();
  const base = protoSrc.match(/const SCENE_DESC=\{([\s\S]*?)\};/);
  if (base) for (const m of base[1].matchAll(/(?:\{|\],)([a-z]+):\[/g)) keys.add(m[1]);
  const more = protoSrc.match(/Object\.assign\(SCENE_DESC,\{([\s\S]*?)\}\);/);
  if (more) for (const m of more[1].matchAll(/^\s*([a-z]+):\[/gm)) keys.add(m[1]);
  for (const m of protoSrc.matchAll(/SCENE_DESC\.([a-z]+)\s*=/g)) keys.add(m[1]);
  return keys;
})();
const uiToolIds = new Set(JSON.parse(read('ui/tools.json')).map(t => t.id));
const indexHtml = read('index.html');
const lines = new Map();
const lineCount = file => { if (!lines.has(file)) lines.set(file, read(file).split('\n').length); return lines.get(file); };

// A file:line reference that exists. Paths are repo-relative.
function fileLineError(ref) {
  const m = /^([\w./-]+):(\d+)$/.exec(ref);
  if (!m) return `not a file:line reference: ${ref}`;
  if (!fs.existsSync(path.join(root, m[1]))) return `no such file: ${m[1]}`;
  const n = Number(m[2]);
  return n >= 1 && n <= lineCount(m[1]) ? null : `line ${n} is past the end of ${m[1]}`;
}

// Resolves a new_home mechanically; returns an error string, or null when it exists.
function homeError(home) {
  let m;
  if ((m = /^tool:(.+)$/.exec(home))) return uiToolIds.has(m[1]) ? null : `ui/tools.json has no tool ${m[1]}`;
  if ((m = /^settings:([a-z]+)(?:#(.+))?$/.exec(home))) {
    if (!settingsSections.has(m[1])) return `the prototype has no Settings section ${m[1]}`;
    if (!m[2]) return null;
    const pairs = [`["${m[2]}","${m[1]}"]`, `['${m[2]}','${m[1]}']`];
    return pairs.some(p => protoSrc.includes(p)) ? null : `the prototype's Settings index has no "${m[2]}" in ${m[1]}`;
  }
  if ((m = /^scene:([a-z]+)$/.exec(home))) return sceneKeys.has(m[1]) ? null : `the prototype has no scene ${m[1]}`;
  if ((m = /^view:([a-z]+)$/.exec(home))) return indexHtml.includes(`id="v-${m[1]}"`) ? null : `index.html has no #v-${m[1]}`;
  return fileLineError(home);
}

test('the inventory is well formed: unique ids, known kinds, statuses and phases', () => {
  assert.ok(inv.entries.length > 300, 'the inventory lists the whole prod app');
  assert.equal(byId.size, inv.entries.length, 'ids are unique');
  for (const e of inv.entries) {
    assert.ok(KINDS.includes(e.kind), `${e.id}: kind ${e.kind}`);
    assert.ok(STATUSES.includes(e.status), `${e.id}: status ${e.status}`);
    assert.ok(PHASES.includes(e.phase), `${e.id}: phase ${e.phase}`);
    assert.ok(typeof e.name === 'string' && e.name.trim(), `${e.id}: name`);
    assert.equal(fileLineError(e.prod_source), null, `${e.id}: prod_source ${e.prod_source}`);
    if (e.status === 'missing') assert.equal(e.new_home, null, `${e.id}: a missing item has no home`);
    else assert.ok(typeof e.new_home === 'string' && e.new_home, `${e.id}: ${e.status} needs a new_home`);
  }
});

test('every prod tool in the real registry is in the inventory', () => {
  const ids = registryToolIds();
  assert.ok(ids.size >= 150, `registry parse found only ${ids.size} tools`);
  const absent = [...ids].filter(id => byId.get(`tool.${id}`)?.kind !== 'tool');
  assert.deepEqual(absent, [], 'add these prod tools to docs/parity/prod-inventory.json');
});

test('every prod settings control is in the inventory', () => {
  const src = read('assets/officekit-settings-index.js');
  const index = JSON.parse(src.slice(src.indexOf('{'), src.lastIndexOf('}') + 1));
  const absent = index.settings.map(s => s.id).filter(id => !byId.has(`setting.${id}`));
  assert.deepEqual(absent, [], 'add these prod settings to docs/parity/prod-inventory.json');
  const panes = Object.keys(index.categories).filter(id => !byId.has(`settings.pane.${id}`));
  assert.deepEqual(panes, [], 'add these Settings panes to docs/parity/prod-inventory.json');
});

test('every missing item is a known gap with a reason and the phase that closes it', () => {
  assert.ok(Array.isArray(inv.known_gaps), 'known_gaps is an array');
  const gaps = new Map(inv.known_gaps.map(g => [g.id, g]));
  for (const g of inv.known_gaps) {
    assert.ok(typeof g.reason === 'string' && g.reason.trim().length > 10 && g.reason !== 'TODO', `${g.id}: reason`);
    assert.ok(PHASES.includes(g.phase), `${g.id}: phase ${g.phase}`);
    assert.equal(byId.get(g.id)?.status, 'missing', `${g.id}: a known gap must be a missing entry`);
  }
  const unlisted = inv.entries.filter(e => e.status === 'missing' && !gaps.has(e.id)).map(e => e.id);
  assert.deepEqual(unlisted, [], 'list these in known_gaps with a reason and a phase');
});

test('every new_home that can be resolved mechanically exists', () => {
  const broken = inv.entries.filter(e => e.new_home).map(e => [e.id, homeError(e.new_home)]).filter(([, err]) => err);
  assert.deepEqual(broken, []);
});

test('the resolver rejects homes that do not exist', () => {
  assert.match(homeError('tool:no_such_tool'), /no tool/);
  assert.match(homeError('settings:nowhere'), /no Settings section/);
  assert.match(homeError('settings:general#No such row'), /no "No such row"/);
  assert.match(homeError('scene:nowhere'), /no scene/);
  assert.match(homeError('view:nowhere'), /no #v-nowhere/);
  assert.match(homeError('ui/proto/core.js:999999'), /past the end/);
  assert.equal(homeError('settings:general#Theme'), null);
  assert.equal(homeError('scene:launcher'), null);
});
