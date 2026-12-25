// Settings › Screenshots › Capture bar in the new UI (ui/wire/settings.js, PANE.screenshots), against what 1.0.190's
// card (assets/officekit-capture-bar.js, no longer loaded) showed and saved. The pane's own code is cut out of the wire
// file and run in a vm with the prototype's row builder (ui/proto/parity-settings.js), so the rows, the option lists,
// the saved values and the updates sent to capture_bar_settings_save are the real ones. The 1.0.190 side is
// tests/fixtures/capture-bar-settings-parity.json, captured from the old card for the scenarios in
// tests/helpers/capture-bar-render.mjs.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';
import vm from 'node:vm';
import { CAPTURE_BAR_SCENARIOS } from './helpers/capture-bar-render.mjs';

const read = path => fs.readFileSync(new URL(`../${path}`, import.meta.url), 'utf8');
const wire = read('ui/wire/settings.js');
const proto = read('ui/proto/parity-settings.js');
const core = read('ui/proto/core.js');
const fixture = JSON.parse(read('tests/fixtures/capture-bar-settings-parity.json'));

/** The text from `from` up to (not including) `to`; both must be there. */
function cut(source, from, to) {
  const a = source.indexOf(from), b = a < 0 ? -1 : source.indexOf(to, a + from.length);
  assert.ok(a >= 0 && b > a, `“${from.trim()}” … “${to.trim()}” is in the source`);
  return source.slice(a, b);
}

const esc = /^const esc=.*$/m.exec(core);
assert.ok(esc, 'ui/proto/core.js has esc');
const CODE = [
  esc[0],
  'const pgOk=()=>true, pgP=()=>({label:""}), BYID={}, PS={}, ico=()=>"";',
  cut(proto, 'const ICO_ITEM=', '\nfunction srow(r){'),
  cut(proto, '\nfunction srow(r){', "\n  if(k==='status')"), '}',
  'const srow0=srow;',
  cut(wire, '  const tagFirst=', '\n\n  /* ══ Permissions'),
  cut(wire, '  async function saveCb(sec,update){', '\n  const ds=()=>'),
  cut(wire, '  const SHOT=[', '\n\n  /* ── General (1.0.190'),
  cut(wire, '  async function macAct(key,el){', '\n  async function macChange(key,x){'),
  cut(wire, '  async function macChange(key,x){', '\n  // Recording a global shortcut'),
  `const CARDS=({${cut(proto, "  screenshots:{t:'Screenshots'", "\n  dictation:{t:'Dictation'").replace(/,\s*$/, '')}}).screenshots.cards;`,
  '({ PANE, CARDS, macAct, macChange, srow0 })',
].join('\n');

/**
 * The Screenshots pane for one saved state. `settings` is what capture_bar_settings answers, `pipelines` the saved image
 * pipelines, `shortcut` the stored capture shortcut choice ('1' ⌘⇧6, '2' ⌃⇧S, '0' Off). Saves are answered as the shell
 * answers them (privacy and sources merged field by field), or refused with `refuse`.
 */
function pane({ settings, pipelines = [], shortcut = '1', refuse = null }) {
  const saves = [], said = [];
  let stored = JSON.parse(JSON.stringify(settings));
  const invoke = async (command, args) => {
    assert.equal(command, 'capture_bar_settings_save');
    saves.push(JSON.parse(JSON.stringify(args.update)));
    if (refuse) throw refuse;
    const next = { ...stored };
    for (const [field, value] of Object.entries(args.update)) next[field] = field === 'sources' || field === 'privacy' ? { ...next[field], ...value } : value;
    stored = next;
    return JSON.parse(JSON.stringify(stored));
  };
  const SR = { cb: JSON.parse(JSON.stringify(settings)), folder: '~/Desktop/Shots', pipes: pipelines.map(p => ({ id: p.id, name: p.name })) };
  const context = {
    SR, PANE: {}, st: { sset: 'screenshots' },
    localStorage: { getItem: key => (key === 'officekit.screenshot-shortcut' ? shortcut : null) },
    native: () => invoke, call: async () => null, redraw() {}, readFeatures: async () => {},
    say: (sec, text, error = false) => said.push([text, error]),
    errText: (e, fallback) => (typeof e === 'string' && e ? e : (e && e.message) || fallback),
    OfficeKitClipboard: { call: async () => ({ ok: false }) },
  };
  const { PANE, CARDS, macAct, macChange, srow0 } = vm.runInNewContext(CODE, context);
  const card = CARDS.find(([title]) => title === 'Capture bar')[1];
  // As ui/wire/settings.js draws a row: the pane's own answer ('' means the row is not drawn), else the prototype's row.
  const rows = () => card.map(row => { const own = PANE.screenshots.row(row); return [row, own === undefined ? srow0(row) : own]; });
  const markup = () => rows().map(([, html]) => html).join('');
  const control = key => {
    const html = rows().map(([, h]) => h).find(h => typeof h === 'string' && h.includes(`data-sk="${key}"`));
    if (!html) return null;
    if (html.includes('<select ')) {
      const options = [...html.matchAll(/<option value="([^"]*)" (selected)?>(.*?)<\/option>/g)].map(([, value, chosen, label]) => ({ value, label, chosen: !!chosen }));
      return { options: options.map(o => [o.value, o.label]), value: options.find(o => o.chosen).value, html };
    }
    if (html.includes('role="radiogroup"')) return { value: /data-v="([^"]+)" tabindex="0" aria-label="[^"]+" aria-checked="true"/.exec(html)?.[1], html };
    return { checked: /aria-checked="true"/.test(html), html };
  };
  const toggle = key => macAct(key, { getAttribute: () => String(control(key).checked), dataset: {} });
  const choose = (key, value) => macChange(key, { value });
  return { SR, saves, said, rows, markup, control, toggle, choose };
}

const BASE = CAPTURE_BAR_SCENARIOS['on, privacy saved, no pipelines'].settings;
const DEFAULTS = { maskStyle: 'partial', maskFaces: true, maskBarcodes: true, maskNew: false };
const settle = () => new Promise(resolve => setTimeout(resolve, 0));
const oldOptions = html => [...html.matchAll(/<option value="([^"]+)">([^<]*)<\/option>/g)].map(([, value, label]) => [value, label]);

test('the Privacy group follows Behaviour with the same rows, labels, help text and mask styles', () => {
  const p = pane({ settings: { ...BASE, privacy: DEFAULTS } });
  const html = p.markup();
  const privacyAt = html.indexOf('<div class="ssub">Privacy</div>');
  assert.ok(privacyAt > html.indexOf('<div class="ssub">Behaviour</div>'), 'Privacy comes after Behaviour');
  assert.ok(privacyAt > html.indexOf('data-sk="cb.corner"'), 'after the Corner row');
  assert.deepEqual([...new Set([...html.slice(privacyAt).matchAll(/data-sk="cb\.([^"]+)"/g)].map(m => m[1]))], ['maskStyle', 'maskFaces', 'maskBarcodes', 'maskNew']);
  for (const text of [
    '<b>Mask style</b><span>How Mask PII covers what it finds</span>',
    '<b>Also mask faces</b><span>Found with Apple Vision on this Mac</span>',
    '<b>Also mask QR codes and barcodes</b><span>They often hold links, names or account numbers</span>',
    '<b>Mask every new screenshot</b><span>Runs before auto-compress. Restore original still undoes it</span>',
  ]) assert.ok(html.includes(text), text);
  assert.deepEqual(p.control('cb.maskStyle').options, [['partial', 'Partial (p•••@acme.com)'], ['box', 'Black box'], ['pixelate', 'Pixelate'], ['blur', 'Blur']]);
});

test('the Capture bar card adds no counted buttons (AGENTS.md button limit)', () => {
  const html = pane({ settings: { ...BASE, privacy: DEFAULTS } }).markup();
  assert.ok(html.includes('data-sk="cb.maskNew"'), 'the card is drawn');
  assert.equal((html.match(/<button\b/g) || []).length, 0);
  assert.doesNotMatch(html, /class="[^"]*\bbtn\b/);
});

test('the saved privacy values show, and the defaults show for settings without a privacy block', () => {
  const saved = pane({ settings: { ...BASE, privacy: { maskStyle: 'pixelate', maskFaces: false, maskBarcodes: true, maskNew: true } } });
  assert.equal(saved.control('cb.maskStyle').value, 'pixelate');
  assert.equal(saved.control('cb.maskFaces').checked, false);
  assert.equal(saved.control('cb.maskBarcodes').checked, true);
  assert.equal(saved.control('cb.maskNew').checked, true);

  const { privacy, ...older } = BASE;
  const before = pane({ settings: older });
  assert.equal(before.control('cb.maskStyle').value, 'partial');
  assert.equal(before.control('cb.maskFaces').checked, true);
  assert.equal(before.control('cb.maskBarcodes').checked, true);
  assert.equal(before.control('cb.maskNew').checked, false);
});

test('each Privacy control saves only its own field, and the other privacy values are kept', async () => {
  const p = pane({ settings: { ...BASE, privacy: DEFAULTS } });
  await p.toggle('cb.maskNew'); await settle();
  await p.choose('cb.maskStyle', 'blur'); await settle();
  await p.toggle('cb.maskFaces'); await settle();
  await p.toggle('cb.maskBarcodes'); await settle();
  assert.deepEqual(p.saves, [
    { privacy: { maskNew: true } },
    { privacy: { maskStyle: 'blur' } },
    { privacy: { maskFaces: false } },
    { privacy: { maskBarcodes: false } },
  ]);
  assert.equal(p.control('cb.maskNew').checked, true, 'kept after the later saves');
  assert.equal(p.control('cb.maskStyle').value, 'blur');
  assert.equal(p.control('cb.maskFaces').checked, false);
  assert.equal(p.control('cb.maskBarcodes').checked, false);
});

test('a refused save puts the saved value back and says why', async () => {
  const p = pane({ settings: { ...BASE, privacy: DEFAULTS }, refuse: 'Choose Partial, Black box, Pixelate or Blur.' });
  await p.choose('cb.maskStyle', 'blur'); await settle();
  assert.equal(p.control('cb.maskStyle').value, 'partial');
  assert.deepEqual(p.said.at(-1), ['Choose Partial, Black box, Pixelate or Blur.', true]);
  await p.toggle('cb.maskNew'); await settle();
  assert.equal(p.control('cb.maskNew').checked, false);
});

test('the other controls send what 1.0.190 sent: sources, auto action, close delay, kept days and corner', async () => {
  const p = pane({ settings: { ...BASE, privacy: DEFAULTS }, pipelines: [{ id: 'p1', name: 'Shrink for Slack' }] });
  await p.toggle('cb.shortcut'); await settle();
  await p.choose('cb.autoAction', 'convert:webp'); await settle();
  await p.choose('cb.autoAction', 'pipeline:p1'); await settle();
  await p.choose('cb.autoAction', 'off'); await settle();
  await p.choose('cb.closeAfterSeconds', '0'); await settle();
  await p.choose('cb.keepOriginalsDays', '30'); await settle();
  assert.deepEqual(p.saves, [
    { sources: { shortcut: true } },
    { autoAction: { kind: 'convert', format: 'webp' } },
    { autoAction: { kind: 'pipeline', pipelineId: 'p1' } },
    { autoAction: { kind: 'off' } },
    { closeAfterSeconds: 0 },
    { keepOriginalsDays: 30 },
  ]);
  assert.equal(p.control('cb.folder').checked, true, 'the other source is kept');
});

test('turning the bar on with no source chosen also turns on macOS screenshots', async () => {
  const p = pane({ settings: { ...BASE, enabled: false, sources: { shortcut: false, folder: false, clipboard: false } } });
  await p.toggle('cb.enabled'); await settle();
  assert.deepEqual(p.saves, [{ enabled: true, sources: { folder: true } }]);
  const q = pane({ settings: { ...BASE, enabled: false, sources: { shortcut: true, folder: false, clipboard: false } } });
  await q.toggle('cb.enabled'); await settle();
  assert.deepEqual(q.saves, [{ enabled: true }]);
});

// 1.0.190 kept the rows and disabled them while the bar was off (its details block was hidden); the new pane does not
// draw them. What is compared per scenario: every list of choices, the chosen values, each switch, and the help lines.
for (const [name, scenario] of Object.entries(CAPTURE_BAR_SCENARIOS)) {
  test(`the Screenshots pane shows the choices and values 1.0.190's card showed: ${name}`, () => {
    const before = fixture[name];
    const p = pane({ settings: scenario.settings, pipelines: (scenario.pipelines || []).filter(x => x.media === 'image'), shortcut: scenario.shortcutLabel ? '2' : '0' });
    assert.equal(p.control('cb.enabled').checked, before.controls['cb-enabled'].checked);
    const details = ['cb.folder', 'cb.shortcut', 'cb.clipboard', 'cb.autoAction', 'cb.closeAfterSeconds', 'cb.keepOriginalsDays', 'cb.corner', 'cb.maskStyle', 'cb.maskFaces', 'cb.maskBarcodes', 'cb.maskNew'];
    if (before.detailsHidden) {
      for (const key of details) assert.equal(p.control(key), null, `${key} is not drawn while the bar is off`);
      assert.doesNotMatch(p.markup(), /class="ssub"/, 'nor the group headings');
      return;
    }
    for (const key of ['folder', 'shortcut', 'clipboard', 'maskFaces', 'maskBarcodes', 'maskNew']) {
      assert.equal(p.control(`cb.${key}`).checked, before.controls[`cb-${key}`].checked, key);
    }
    for (const key of ['autoAction', 'closeAfterSeconds', 'keepOriginalsDays', 'maskStyle']) {
      assert.equal(p.control(`cb.${key}`).value, before.controls[`cb-${key}`].value, key);
    }
    assert.equal(p.control('cb.corner').value, scenario.settings.corner);
    // The choices and their values. A pipeline's own name is compared by value only: see the Gaps in
    // docs/parity/test-migration/node-media-images-dictation.md (the new pane does not escape it).
    const was = oldOptions(before.controls['cb-autoAction'].options), now = p.control('cb.autoAction').options;
    assert.deepEqual(now.map(o => o[0]), was.map(o => o[0]));
    const named = value => value.startsWith('pipeline:') && value !== `pipeline:${scenario.settings.autoAction.pipelineId}`;
    assert.deepEqual(now.filter(o => !named(o[0]) && o[0] !== 'pipeline:p2').map(o => o[1]), was.filter(o => !named(o[0]) && o[0] !== 'pipeline:p2').map(o => o[1]));
    // The fixed lists were in the old card's row markup.
    for (const key of ['closeAfterSeconds', 'keepOriginalsDays', 'maskStyle']) {
      const select = new RegExp(`<select id="cb-${key}"[^>]*>(.*?)</select>`).exec(before.rows);
      assert.ok(select, `the old card had ${key}`);
      assert.deepEqual(p.control(`cb.${key}`).options, oldOptions(select[1]), key);
    }
    assert.ok(p.control('cb.folder').html.includes(`<span>${before.help.folder}</span>`), 'the watched folder line');
    const shortcutLine = scenario.shortcutLabel ? '⌃⇧S opens the preview instead of the main window' : 'Your capture shortcut opens the preview instead of the main window';
    assert.ok(p.control('cb.shortcut').html.includes(`<span>${shortcutLine}</span>`), 'the shortcut line');
  });
}
