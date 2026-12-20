import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import vm from './helpers/vm.mjs';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const html = fs.readFileSync(path.join(root, 'index.html'), 'utf8');
const catalog = fs.readFileSync(path.join(root, 'officekit/engines/engine_comms.py'), 'utf8');
const searchFetcher = html.match(/async function fetchToolSearchResults\(query = ''\) \{[\s\S]*?\n        \}/)?.[0];
// Catalogue entries found by search but not listed when browsing (UI item 18): the catalogue's `search_only` flag.
const searchOnly = html.match(/const officekitBrowsableTools =[^\n]+\n(?:\s+\/\/[^\n]*\n)?\s+const officekitToolCategories = [^\n]+/)?.[0];

test('the app opens on one Tools page: heading, chips, Recent, Favorites and every tool by category', () => {
  assert.match(html, /<section id="tab-tools"[^>]*>/);
  // The sidebar's Start and Activity items keep the old tab names (redesign, 2026-12-19).
  assert.match(fs.readFileSync(new URL('../assets/officekit-sidebar.js', import.meta.url), 'utf8'), /LEGACY_TABS = Object\.freeze\(\{ start: 'tools', activity: 'activity', settings: 'settings' \}\)/);
  assert.match(html, /id="tab-activity"/);
  assert.doesNotMatch(html, /data-sidebar-tab="history"/);
  // Home, All Tools, Favorites and Recent tools are one page now.
  for (const gone of ['tab-home', 'tab-favorites', 'tab-recents', 'tool-gallery-home', 'tool-gallery-category', 'sidebar-categories']) {
    assert.doesNotMatch(html, new RegExp(`id="${gone}"`), `${gone} is gone`);
  }
  assert.doesNotMatch(html, /data-sidebar-tab="(?:home|favorites|recents)"/);
  assert.match(html, /id="officekit-activity-history"/);
  // The visible title is gone (approved 2026-12-05); the heading stays for screen readers.
  assert.match(html, /<h1 id="tools-heading" class="ok-visually-hidden">Tools<\/h1>/);
  assert.match(html, /<p class="ok-tools-sub">Everything runs on this Mac<\/p>/);
  for (const id of ['tool-gallery-chips', 'tools-recent', 'tool-gallery-recent', 'tools-favorites', 'tool-gallery-favorites', 'tool-gallery-results', 'tool-gallery-status']) {
    assert.match(html, new RegExp(`id="${id}"`));
  }
  assert.match(html, /id="tools-recent"[^>]*hidden/, 'Recent starts hidden and shows only with history');
  assert.match(html, /data-gallery-view="gallery"/);
  assert.match(html, /data-gallery-view="list"/);
  // The marketing copy and links are gone.
  assert.doesNotMatch(html, /Open Tool →|View all →|Browse all tools →|Everything runs on this Mac, nothing is uploaded/);
  assert.match(html, /switchTab\('tools'\);\s*\n/, 'startup opens Tools');
  assert.doesNotMatch(html, /requestAnimationFrame\(\(\) => document\.getElementById\('tool-gallery-search'\)\?\.focus/, 'opening the app does not focus a search box');
  assert.match(html, /<body[^>]*>/);
});

test('the empty Favorites line and the remembered grid and chip are in the page code', () => {
  assert.match(html, /Star a tool to keep it here/);
  assert.match(html, /OFFICEKIT_TOOLS_VIEW_KEY = 'officekit\.tools\.view'/);
  assert.match(html, /OFFICEKIT_TOOLS_CHIP_KEY = 'officekit\.tools\.chip'/);
  assert.match(html, /OFFICEKIT_TOOLS_FAVORITES_CHIP = '★ Favorites'/);
});

test('category navigation selects the matching chip; there is no category menu and no sidebar list', () => {
  const openSource = html.match(/function openToolCategory\(category\) \{[\s\S]*?\n        \}/)?.[0];
  assert.ok(openSource, 'category navigation action exists');
  assert.ok(searchOnly, 'search-only catalogue entries are declared');
  assert.doesNotMatch(html, /renderSidebarCategories/);
  const context = {
    OFFICEKIT_TOOL_DESTINATIONS: { pdf_merge: {}, system_info: {}, network_dns: {}, ergonomics_eyes: {} },
    officekitToolDestination: id => context.OFFICEKIT_TOOL_DESTINATIONS[id],
    allToolsCache: [
      { id: 'pdf_merge', category: 'PDF & Documents' },
      { id: 'system_info', category: 'System' },
      { id: 'network_dns', category: 'Developer & network' },
      { id: 'ergonomics_eyes', category: 'Ergonomics', search_only: true },
    ],
    officekitReleaseAllowsTool: id => id !== 'network_dns',
    toolGalleryCategory: '',
    OFFICEKIT_TOOLS_CHIP_KEY: 'officekit.tools.chip',
  };

  const effects = [];
  const search = { value: 'old query' };
  context.document = { getElementById: id => id === 'tool-gallery-search' ? search : null };
  context.officekitWriteToolsPreference = (key, value) => effects.push(`remember:${key}=${value}`);
  context.switchTab = tab => effects.push(tab);
  context.renderToolGallery = () => effects.push('render');
  vm.runInNewContext(`${searchOnly}\n${openSource}\nthis.chip = () => toolGalleryCategory;`, context);
  // The ergonomics reminders are search entries only (UI item 18), so their category is not browsable.
  assert.equal(context.openToolCategory('Ergonomics'), false);
  assert.equal(context.openToolCategory('System'), true);
  assert.equal(context.chip(), 'System');
  assert.equal(search.value, '');
  assert.deepEqual(effects, ['remember:officekit.tools.chip=System', 'tools', 'render']);
  assert.equal(context.openToolCategory('Nonexistent'), false);
});

test('developer and network tools share the Developer & network category in search and gallery results', () => {
  const developerTools = catalog.split('\n').filter(line => /"id": "(?:data_converter|devtools_format|url_codec|jwt_inspector|network_dns|network_ping|network_interfaces)"/.test(line));
  assert.equal(developerTools.length, 7);
  assert.ok(developerTools.every(line => /"category": "Developer & network"/.test(line)));
  assert.doesNotMatch(catalog, /"category": "Developer Tools"/);
  assert.doesNotMatch(catalog, /"category": "(?:Developer & Data|Network)"/, 'the old category names are merged');
});

test('navigation merges history into Activity and opens the old Home, Favorites and Recent routes on Tools', () => {
  const switchSource = html.match(/function switchTab\(tab\) \{[\s\S]*?\n        \}/)?.[0];
  const routes = html.match(/const OFFICEKIT_TOOLS_SECTION_ROUTES = [^\n]*/)?.[0];
  assert.ok(switchSource && routes, 'shared tab switcher and the old-route table exist');
  const visible = new Set();
  const selected = new Map();
  const sections = [];
  const ids = ['tools', 'history', 'activity', 'statement', 'converter', 'calculators', 'unlocker', 'dictate', 'pricing'];
  const elements = new Map(ids.map(id => [`tab-${id}`, {
    classList: { add: () => visible.delete(id), remove: () => visible.add(id) },
  }]));
  // The sidebar marks the current item (redesign, 2026-12-19): switchTab tells it the route.
  const sidebar = { update: state => { selected.clear(); selected.set(state.route, 'page'); } };
  const context = {
    window: { OfficeKitSidebar: sidebar },
    OFFICEKIT_PAID_TAB_NAMES: {},
    officekitReleaseProfile: { profile: 'development', tool_ids: [] },
    officekitReleaseAllowsTab: () => true,
    officekitExtensionShellTabs: new Set(),
    officekitShowToolsSection: section => sections.push(section),
    loadToolGallery: () => {},
    document: {
      getElementById: id => elements.get(id) || null,
      querySelectorAll: () => [],
    },
  };
  vm.runInNewContext(`${routes}\n${switchSource}`, context);

  context.switchTab('history');
  assert.deepEqual([...visible], ['activity']);
  assert.equal(selected.get('activity'), 'page');
  // Every old route lands on Tools, at the matching section.
  for (const [route, section] of [['home', ''], ['tools', ''], ['favorites', 'favorites'], ['recents', 'recent']]) {
    sections.length = 0;
    context.switchTab(route);
    assert.deepEqual([...visible], ['tools'], `${route} opens Tools`);
    assert.equal(selected.get('tools'), 'page');
    assert.deepEqual(sections, [section], `${route} section`);
  }
  context.switchTab('converter');
  assert.deepEqual([...visible], ['converter']);
  assert.equal(selected.get('tools'), 'page', 'a tool page keeps Tools selected in the sidebar');
});

test('gallery records only available tool opens and exposes store failures without blocking navigation', () => {
  const selector = html.match(/function selectSearchTool\(toolId\) \{[\s\S]*?\n        \}/)?.[0];
  assert.ok(selector, 'stable-ID tool selector exists');
  const calls = { recent: [], tabs: [], errors: [] };
  const context = {
    officekitReleaseProfile: { profile: 'development', tool_ids: [] },
    OFFICEKIT_TOOL_DESTINATIONS: { loan_emi: { tab: 'calculators', calculator: 'emi' } },
    officekitReleaseAllowsTool: () => true,
    closeGlobalSearchModal: () => {},
    officekitRecordStore: { recordRecent: id => { calls.recent.push(id); return { ok: false, code: 'storage-unavailable' }; } },
    showRecordStoreError: code => calls.errors.push(code),
    switchTab: tab => calls.tabs.push(tab),
    switchCalc: () => {},
    window: {},
    document: { getElementById: () => ({ focus: () => {} }) },
  };
  context.officekitToolDestination = id => context.OFFICEKIT_TOOL_DESTINATIONS[id];
  vm.runInNewContext(selector, context);

  assert.equal(context.selectSearchTool('loan_emi'), true);
  assert.deepEqual(calls.recent, ['loan_emi']);
  assert.deepEqual(calls.tabs, ['calculators']);
  assert.deepEqual(calls.errors, ['storage-unavailable']);
  assert.equal(context.selectSearchTool('unknown_tool'), false);
  assert.deepEqual(calls.recent, ['loan_emi']);
});

test('gallery tiles open directly from their content, with no Open Tool link, and show the star on hover', () => {
  const cardSource = html.match(/function toolCardMarkup\(tool, options = \{\}\) \{[\s\S]*?\n        \}/)?.[0];
  const favoriteIds = html.match(/function officekitToolsFavoriteIds\(\) \{[\s\S]*?\n        \}/)?.[0];
  assert.ok(cardSource && favoriteIds, 'shared tile renderer exists');
  const context = {
    Object,
    OFFICEKIT_TOOL_DESTINATIONS: { loan_emi: { tab: 'calculators' } },
    officekitToolDestination: id => context.OFFICEKIT_TOOL_DESTINATIONS[id],
    officekitRecordStore: { read: () => ({ state: { favorites: [] } }) },
    toolGalleryView: 'gallery',
    officekitEscapeHtml: value => String(value ?? '').replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;').replaceAll("'", '&#39;'),
  };
  vm.runInNewContext(`${favoriteIds}\n${cardSource}`, context);
  const tool = { id: 'loan_emi', name: 'Loan & EMI', category: 'Calculators', desc: 'Estimate a payment', icon: 'fa-calculator' };
  const markup = context.toolCardMarkup(tool);

  assert.match(markup, /<button[^>]*data-open-tool="loan_emi"[^>]*aria-label="Open Loan &amp; EMI"/);
  assert.match(markup, /data-card-tool="loan_emi"/);
  assert.match(markup, /title="Estimate a payment"/, 'the description is the hover tooltip');
  assert.doesNotMatch(markup, /Open Tool|>Open tool</);
  assert.match(markup, /data-favorite-tool="loan_emi"[^>]*aria-pressed="false"/);
  assert.doesNotMatch(markup, /ok-tool-tile__sub/, 'the grid tile has no description line');
  // List view adds the description line; Recent replaces it with the hint.
  assert.match(context.toolCardMarkup(tool, { describe: true }), /<span class="ok-tool-tile__sub" data-tool-kind="tool">Estimate a payment<\/span>/);
  assert.match(context.toolCardMarkup(tool, { hint: '25,000 · 10 min ago' }), /data-tool-kind="hint">25,000 · 10 min ago</);
  // A starred tool says so.
  context.officekitRecordStore = { read: () => ({ ok: true, state: { favorites: ['loan_emi'] } }) };
  assert.match(context.toolCardMarkup(tool), /aria-pressed="true"[^>]*class="[^"]*starred/);
  assert.match(context.toolCardMarkup(tool), /aria-label="Remove from favorites: Loan &amp; EMI"/);
});

test('attachToolCardActions connects Open Tool button and card clicks to selectSearchTool while preserving favorite toggling', () => {
  const attachSource = html.match(/function attachToolCardActions\(container\) \{[\s\S]*?\n        \}/)?.[0];
  assert.ok(attachSource, 'attachToolCardActions exists');

  const openedTools = [];
  const fakeSelect = id => openedTools.push(id);

  const makeClosest = el => sel => {
    if (sel.includes('favorite') && el === favBtn) return favBtn;
    if (sel.includes('open-tool') && el === openBtn) return openBtn;
    if (sel.includes('button') && (el === openBtn || el === favBtn)) return el;
    return null;
  };

  const openBtn = {
    dataset: { openTool: 'pii_redaction' },
    listeners: {},
    addEventListener(event, fn) { this.listeners[event] = fn; },
    click() {
      let stopped = false;
      const event = { stopPropagation: () => { stopped = true; }, target: this };
      this.listeners['click']?.(event);
      if (!stopped) card.click(this);
    }
  };
  openBtn.closest = makeClosest(openBtn);

  const favBtn = {
    dataset: { favoriteTool: 'pii_redaction' },
    listeners: {},
    attributes: { 'aria-pressed': 'false' },
    classList: { toggle() {} },
    getAttribute(name) { return this.attributes[name] ?? null; },
    setAttribute(name, value) { this.attributes[name] = value; },
    focus() {},
    addEventListener(event, fn) { this.listeners[event] = fn; },
    click() {
      let stopped = false;
      const event = { stopPropagation: () => { stopped = true; }, target: this };
      this.listeners['click']?.(event);
      if (!stopped) card.click(this);
    }
  };
  favBtn.closest = makeClosest(favBtn);

  const card = {
    dataset: { cardTool: 'pii_redaction' },
    listeners: {},
    addEventListener(event, fn) { this.listeners[event] = fn; },
    click(target = this) {
      const event = {
        target,
        closest: target.closest || makeClosest(target),
      };
      this.listeners['click']?.(event);
    }
  };
  card.closest = makeClosest(card);

  const container = {
    querySelectorAll(selector) {
      if (selector === '[data-open-tool]') return [openBtn];
      if (selector === '[data-card-tool]') return [card];
      if (selector === '[data-favorite-tool]') return [favBtn];
      return [];
    }
  };

  const context = {
    selectSearchTool: fakeSelect,
    officekitRecordStore: {
      toggleFavorite: () => ({ ok: true }),
      read: () => ({ state: { favorites: [] } })
    },
    renderToolGallery: () => {},
    renderPersonalToolList: () => {},
    document: { getElementById: () => null, querySelectorAll: () => [] }
  };
  vm.runInNewContext(attachSource, context);
  context.attachToolCardActions(container);

  // 1. Clicking Open Tool button triggers selectSearchTool
  openBtn.click();
  assert.deepEqual(openedTools, ['pii_redaction']);

  // 2. Clicking card container triggers selectSearchTool
  card.click();
  assert.deepEqual(openedTools, ['pii_redaction', 'pii_redaction']);

  // 3. Clicking favorite button does NOT trigger selectSearchTool
  favBtn.click();
  assert.deepEqual(openedTools, ['pii_redaction', 'pii_redaction']);
});

test('gallery search results never replace the full catalogue used by Favorites and History', async () => {
  const loader = html.match(/async function loadToolGallery\(\) \{[\s\S]*?\n        \}/)?.[0];
  assert.ok(loader, 'gallery loader exists');
  const search = { value: '' };
  const category = { value: '', innerHTML: '' };
  const status = { textContent: '' };
  const results = { replaceChildren() {} };
  const elements = new Map([
    ['tool-gallery-search', search],
    ['tool-gallery-category', category],
    ['tool-gallery-status', status],
    ['tool-gallery-results', results],
  ]);
  const full = [{ id: 'pdf_merge', category: 'PDF' }, { id: 'loan_emi', category: 'Calculators' }];
  const calls = [];
  const context = {
    allToolsCache: [],
    allToolsLoaded: false,
    galleryToolsCache: [],
    toolGalleryRequest: 0,
    officekitEscapeHtml: value => String(value),
    renderToolGallery: () => {},
    document: { getElementById: id => elements.get(id) },
    officekitStartupFetch: async path => {
      calls.push(path);
      const tools = path.endsWith('q=') ? full : [full[0]];
      return { ok: true, json: async () => ({ tools }) };
    },
  };
  vm.runInNewContext(`${searchOnly}\n${searchFetcher}\n${loader}`, context);

  await context.loadToolGallery();
  search.value = 'pdf';
  await context.loadToolGallery();

  assert.deepEqual(context.allToolsCache.map(tool => tool.id), ['pdf_merge', 'loan_emi']);
  assert.deepEqual(context.galleryToolsCache.map(tool => tool.id), ['pdf_merge']);
  assert.deepEqual(calls, ['/api/tools/search?q=', '/api/tools/search?q=pdf']);
});

test('gallery status uses singular grammar for one search result', async () => {
  const loader = html.match(/async function loadToolGallery\(\) \{[\s\S]*?\n        \}/)?.[0];
  assert.ok(loader);
  const status = { textContent: '' };
  const elements = new Map([
    ['tool-gallery-search', { value: 'PDF to CSV' }],
    ['tool-gallery-category', { value: '', innerHTML: '' }],
    ['tool-gallery-status', status],
    ['tool-gallery-results', { replaceChildren() {} }],
  ]);
  const context = {
    allToolsCache: [], allToolsLoaded: false, galleryToolsCache: [], toolGalleryRequest: 0,
    toolGalleryCategory: '', OFFICEKIT_TOOLS_FAVORITES_CHIP: '★ Favorites',
    officekitEscapeHtml: value => String(value), renderToolGallery() {}, renderPersonalToolList() {},
    document: { getElementById: id => elements.get(id) },
    officekitStartupFetch: async () => ({ ok: true, json: async () => ({ tools: [{ id: 'bank_statement' }] }) }),
  };
  vm.runInNewContext(`${searchOnly}\n${searchFetcher}\n${loader}`, context);
  await context.loadToolGallery();
  assert.equal(status.textContent, '1 tool');
});

test('gallery replaces its permanent loading state with the existing recovery message after an API timeout', async () => {
  const loader = html.match(/async function loadToolGallery\(\) \{[\s\S]*?\n        \}/)?.[0];
  assert.ok(loader);
  const status = { textContent: '' };
  let cleared = false;
  const elements = new Map([
    ['tool-gallery-search', { value: '' }],
    ['tool-gallery-category', { value: '', innerHTML: '' }],
    ['tool-gallery-status', status],
    ['tool-gallery-results', { replaceChildren: () => { cleared = true; } }],
  ]);
  const context = {
    allToolsCache: [], allToolsLoaded: false, galleryToolsCache: [], toolGalleryRequest: 0,
    officekitStartupFetch: async () => { throw new Error('OfficeKit local API request timed out.'); },
    document: { getElementById: id => elements.get(id) },
  };
  vm.runInNewContext(loader, context);

  await context.loadToolGallery();

  assert.equal(status.textContent, 'The tool catalog could not be loaded. Check that OfficeKit is ready, then try again.');
  assert.equal(cleared, true, 'stale results are cleared when the catalogue cannot load');
});

test('local-record storage failures remain visible on Favorites and Activity screens', () => {
  const noticeSource = html.match(/function showRecordStoreError\(code\) \{[\s\S]*?\n        \}/)?.[0];
  assert.ok(noticeSource);
  const classes = new Set(['hidden']);
  const notice = { classList: { remove: name => classes.delete(name), add: name => classes.add(name) } };
  const noticeText = { textContent: '' };
  const galleryStatus = { textContent: '' };
  const context = { document: { getElementById: id => id === 'record-store-notice' ? notice : id === 'record-store-notice-text' ? noticeText : id === 'tool-gallery-status' ? galleryStatus : null } };
  vm.runInNewContext(noticeSource, context);
  context.showRecordStoreError('storage-unavailable');
  assert.match(noticeText.textContent, /storage-unavailable/);
  assert.equal(classes.has('hidden'), false);
});

test('file utility search destinations open their selected local workspace task', () => {
  const destinations = html.match(/const OFFICEKIT_TOOL_DESTINATIONS = Object\.freeze\(\{([\s\S]*?)\n        \}\);/)?.[1];
  assert.ok(destinations);
  for (const [toolId, action] of [['batch_rename', 'rename'], ['dup_finder', 'duplicates'], ['storage_analyzer', 'storage'], ['file_split_join', 'split_join']]) {
    assert.match(destinations, new RegExp(`${toolId}: \\{ tab: 'workspace', fileTool: '${action}' \\}`));
  }
  const selector = html.match(/function selectSearchTool\(toolId\) \{[\s\S]*?\n        \}/)?.[0];
  assert.ok(selector);
  const calls = { workspace: [] };
  const context = {
    officekitReleaseProfile: { profile: 'development', tool_ids: [] },
    OFFICEKIT_TOOL_DESTINATIONS: { batch_rename: { tab: 'workspace', fileTool: 'rename' } },
    officekitReleaseAllowsTool: () => true,
    officekitRecordStore: { recordRecent: () => ({ ok: true }) },
    closeGlobalSearchModal: () => {},
    switchTab: tab => calls.workspace.push(tab),
    openFilesystemTool: tool => calls.workspace.push(tool),
    window: {},
    document: { getElementById: () => null },
  };
  context.officekitToolDestination = id => context.OFFICEKIT_TOOL_DESTINATIONS[id];
  vm.runInNewContext(selector, context);
  assert.equal(context.selectSearchTool('batch_rename'), true);
  assert.deepEqual(calls.workspace, ['workspace', 'rename']);
});

test('approved workspace flow provides local-copy, preview/report, download and clear controls', () => {
  assert.match(html, /<section id="tab-workspace"[^>]*>/);
  for (const id of ['workspace-files-input', 'workspace-import-button', 'workspace-tool-title', 'workspace-run-button', 'workspace-download-button', 'workspace-clear-button', 'workspace-status', 'workspace-results']) {
    assert.match(html, new RegExp(`id="${id}"`));
  }
  assert.match(html, /webkitdirectory/);
  assert.match(html, /officekitImportFiles\(/);
  assert.match(html, /officekitCreateRenameArtifact\(/);
  assert.match(html, /officekitDuplicateReport\(/);
  assert.match(html, /officekitStorageReport\(/);
  assert.match(html, /officekitClearWorkspace\(/);
  assert.match(html, /Download outputs before clearing temporary storage/i);
});

test('switching file tools keeps a generated rename output available until the workspace is cleared', () => {
  const switcher = html.match(/function openFilesystemTool\(action\) \{[\s\S]*?\n        \}/)?.[0];
  const runner = html.match(/async function runFilesystemTool\(\) \{[\s\S]*?\n        \}/)?.[0];
  const creator = html.match(/async function createWorkspaceArtifact\(\) \{[\s\S]*?\n        \}/)?.[0];
  const clearer = html.match(/async function clearFilesystemWorkspace\(\) \{[\s\S]*?\n        \}/)?.[0];
  assert.ok(switcher && runner && creator && clearer);
  assert.match(switcher, /classList\.toggle\('hidden', !fileWorkspaceArtifactId\)/);
  assert.match(runner, /classList\.toggle\('hidden', !fileWorkspaceArtifactId\)/);
  assert.match(creator, /if \(!fileWorkspaceId \|\| !fileWorkspaceRenameRequest \|\| fileWorkspaceArtifactId\) return/);
  assert.match(clearer, /fileWorkspaceArtifactId = null/);
  assert.doesNotMatch(switcher, /fileWorkspaceArtifactId = null/);
});
