import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';

const source = fs.readFileSync('assets/officekit-action-icons.js', 'utf8');
const context = vm.createContext({});
vm.runInContext(source, context);
const { iconForLabel } = context.OfficeKitActionIcons;

test('action icons express the action and preserve quiet exceptions', () => {
  for (const [label, icon] of Object.entries({
    'Choose folder…': 'folder-open', 'Choose files…': 'file-arrow-up',
    'Find duplicates': 'magnifying-glass', 'Select copies': 'check-double',
    'Move selected to Trash': 'trash-can', 'Copy report': 'copy',
    'Download PDF': 'download', 'Calculate': 'calculator',
    'Sign with certificate': 'signature', 'Remove metadata': 'eraser',
    'Verify signatures': 'shield-halved', 'Save image': 'floppy-disk',
  })) assert.equal(iconForLabel(label), icon, label);
  for (const label of ['Cancel', 'Clear selection', 'Reset selection', 'Close', '7', '+', 'Gallery']) {
    assert.equal(iconForLabel(label), null, label);
  }
});

test('text-link buttons such as the screenshot Delete link are never decorated as icon pills (UX-4)', () => {
  // The decorator skips in-text links (class "link"); a decorated Delete renders as a red pill button in the strip.
  // Shared text links and segmented options are skipped too, so they never become counted .btn buttons.
  assert.match(source, /\[data-pdf-tool\], \.link, \.ok-text-link, \.ok-segment'\)\) return;/);
});

test('decorate leaves text links and segmented options alone', () => {
  const classes = new Set(['ok-text-link']);
  const button = {
    matches: selector => selector === 'button' || (selector.includes('.ok-text-link') && classes.has('ok-text-link')),
    closest: () => null,
    textContent: 'Show all 7 settings',
    querySelector: () => null,
    classList: { add: name => classes.add(name), remove: name => classes.delete(name), contains: name => classes.has(name) },
    prepend: () => assert.fail('no icon is added to a text link'),
  };
  context.OfficeKitActionIcons.decorate(button);
  assert.deepEqual([...classes], ['ok-text-link']);
});

test('window layout rows are not decorated: "Previous screen" stays a plain row, not an arrow pill', () => {
  const classes = new Set(['ok-snap-apply']);
  const button = {
    matches: selector => selector === 'button',
    closest: selector => (selector.split(',').map(part => part.trim()).includes('.ok-snap-row') ? {} : null),
    textContent: 'Previous screen',
    querySelector: () => null,
    classList: { add: name => classes.add(name), remove: name => classes.delete(name), contains: name => classes.has(name) },
    prepend: () => assert.fail('no icon is added to a window layout row'),
  };
  context.OfficeKitActionIcons.decorate(button);
  assert.deepEqual([...classes], ['ok-snap-apply']);
});

test('every action icon exists in the bundled Font Awesome version', () => {
  const css = fs.readFileSync('node_modules/@fortawesome/fontawesome-free/css/all.css', 'utf8');
  const names = [...source.matchAll(/, '([a-z][a-z-]+)'\]/g)].map(match => match[1]);
  const files = fs.readFileSync('assets/officekit-files.js', 'utf8');
  const mapping = files.match(/dataset.actionIcon\s*=\s*\{([^}]+)\}/)?.[1] || '';
  names.push(...[...mapping.matchAll(/:'([^']+)'/g)].map(match => match[1]));
  // Font Awesome 6 wrote `.fa-name::before`; 7 writes `.fa-name{--fa:...}`, often in a selector list.
  for (const name of new Set(names)) assert.ok(new RegExp(`\\.fa-${name}(?:::before)?\\s*[,{]`).test(css), name);
});

test('desktop UI packaging includes the action icon module', () => {
  assert.match(fs.readFileSync('index.html', 'utf8'), /assets\/officekit-action-icons\.js/);
  assert.match(fs.readFileSync('scripts/build-ui-assets.mjs', 'utf8'), /officekit-action-icons\.js/);
});
