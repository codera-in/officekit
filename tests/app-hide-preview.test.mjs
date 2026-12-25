import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';
import vm from 'node:vm';

// Hide personal details shows, in the file, what the saved copy will read in each place (ui/look/hide.js hdLeft). The
// engine (officekit/engines/engine_pii_redaction.py) keeps a hint of a detail it found when masking, and replaces a
// place marked by hand whole, in both modes: nothing the scan knows says which part of it is safe to keep.
const source = fs.readFileSync(new URL('../ui/look/hide.js', import.meta.url), 'utf8');
const line = name => { const found = source.split('\n').filter(l => l.startsWith(`const ${name}=`)); assert.equal(found.length, 1, `one "const ${name}=" in ui/look/hide.js`); return found[0]; };
const left = how => vm.runInNewContext(`${line('hdSaid')}\n${line('hdLeft')}\nhdLeft`, { HIDE: { how } });
const found = { id: 'a', type: 'email', value: 'jordan@example.com', hidden: 'j•••••@example.com' };
const marked = { id: 'own1', own: true, block: 'text', start: 18, end: 23, value: 'Ellis' };
const box = { id: 'own2', own: true, page: 1, box: [0.1, 0.1, 0.4, 0.2] };

test('Mask: a detail the scan found keeps its hint, text marked by hand reads [REDACTED] as the saved copy does', () => {
  const said = left('mask');
  assert.equal(said(found, true), 'j•••••@example.com');
  assert.equal(said(marked, true), '[REDACTED]');
  assert.doesNotMatch(said(marked, true), /•|Ellis/); // no bullets, none of its letters
  assert.equal(said({ ...marked, value: 'Jordan Ellis' }, true), '[REDACTED]');
  assert.equal(said(box, false), ''); // a part of a page is covered, with nothing written on it
});

test('Black out: every place reads [REDACTED], and a part of a page is covered', () => {
  const said = left('redact');
  assert.equal(said(found, true), '[REDACTED]');
  assert.equal(said(marked, true), '[REDACTED]');
  assert.equal(said(found, false), '');
  assert.equal(said(box, false), '');
});

test('the engine replaces a hand-marked place whole in both modes', () => {
  const engine = fs.readFileSync(new URL('../officekit/engines/engine_pii_redaction.py', import.meta.url), 'utf8');
  assert.match(engine, /replacement = "\[REDACTED\]" if mode == "redact" or hit\["type"\] == "own" else cls\._mask_value\(/);
});
