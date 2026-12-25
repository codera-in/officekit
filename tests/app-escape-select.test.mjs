import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';
import { HOSTILE, liveParts, openApp, readMarkup, showsAsText } from './helpers/hostile-page.mjs';

// Two holes the test migration found (tests/app-hostile-input-parity.test.mjs holds the rest of the hostile-input
// checks). The shared escaper left ' alone, where the old page's turned it into &#39;. And a Settings select row wrote
// its option labels as they came: a saved Media pipeline's name is one of them ("Run pipeline: <name>",
// ui/wire/settings.js AUTO), so a name could become markup. The app is started as it ships and its own render code is
// handed the values.
const read = f => fs.readFileSync(new URL(`../${f}`, import.meta.url), 'utf8');
const PIPELINES = ['<img src=x onerror=alert(1)>', "x' onmouseover='alert(1)", HOSTILE.script, HOSTILE.double, 'Tom & Jerry’s <web> set'];

test("the shared escaper turns ' into &#39; as the old page's did, with & < > \" as before", async () => {
  const esc = (await openApp()).inside('esc');
  assert.equal(esc("it's"), 'it&#39;s');
  assert.equal(esc(`<&>"' café`), '&lt;&amp;&gt;&quot;&#39; café');
  assert.equal(esc(null), ''); assert.equal(esc(undefined), ''); assert.equal(esc(0), '0');
  for (const value of Object.values(HOSTILE)) assert.doesNotMatch(esc(value), /[<>"']/);
  // Whatever quotes an attribute, the value stays inside it, and reads back as it was.
  for (const quote of ['"', "'"]) {
    const html = `<a class="link" title=${quote}${esc(HOSTILE.single)} ${esc(HOSTILE.double)}${quote}>x</a>`, [a] = readMarkup(html).tags;
    assert.deepEqual(liveParts(html), [], quote);
    assert.deepEqual(Object.keys(a.attrs), ['class', 'title'], quote);
    assert.equal(a.attrs.title, `${HOSTILE.single} ${HOSTILE.double}`, quote);
  }
  // Escaped once: an entity is not escaped a second time by the escaper's own output being read as text.
  assert.equal(readMarkup(`<b>${esc("Don't")}</b>`).text, "Don't");
});

test('a select row writes its option labels as text: a pipeline named as markup or as an attribute stays a name', async () => {
  const app = await openApp(), srow = app.inside('srow');
  const labels = ['Compress, keep format', ...PIPELINES.map(name => `Run pipeline: ${name}`), 'Off — just show the preview'];
  const html = srow(['sel', 'Auto-compress', 'What happens to a new screenshot', labels, 1]);
  assert.deepEqual(liveParts(html), [], 'a pipeline name became live markup');
  const { tags } = readMarkup(html);
  assert.deepEqual([...new Set(tags.map(t => t.name))].sort(), ['b', 'div', 'option', 'select', 'span'], 'no element but the row’s own');
  const options = tags.filter(t => t.name === 'option');
  assert.equal(options.length, labels.length);
  for (const option of options) assert.deepEqual(Object.keys(option.attrs).filter(a => a !== 'selected'), [], 'an option has no attribute a name wrote');
  assert.equal(options.filter(o => 'selected' in o.attrs).length, 1);
  for (const label of labels) assert.ok(showsAsText(html, label), `“${label}” is on the page as words`);
  // Each label once, between its own option's tags, in order.
  const texts = [...html.matchAll(/<option[^>]*>([^<]*)<\/option>/g)].map(m => readMarkup(m[1]).text);
  assert.deepEqual(texts, labels);
  // The wired row (R.sel) hands its labels to this same render point, and escapes each value itself.
  assert.match(read('ui/wire/settings.js'), /sel:\(r,opts,idx,key,disabled\)=>\{ let i=0; return srow0\(\['sel',r\[1\],r\[2\],opts\.map\(o=>o\[1\]\),/);
  assert.match(read('ui/wire/settings.js'), /`<option value="\$\{esc\(String\(opts\[i\+\+\]\[0\]\)\)\}" `/);
  assert.match(read('ui/wire/settings.js'), /\(SR\.pipes\|\|\[\]\)\.map\(p=>\[`pipeline:\$\{p\.id\}`,`Run pipeline: \$\{p\.name\}`\]\)/);
});

test('both copies of the select row escape the label, and no label in the source is meant as markup', () => {
  // srow is declared in core.js and again in parity-settings.js (the later one is the one that runs).
  for (const file of ['ui/proto/core.js', 'ui/proto/parity-settings.js']) {
    const rows = read(file).split('\n').filter(line => /if\(k==='sel'\) return /.test(line));
    assert.equal(rows.length, 1, file);
    assert.match(rows[0], /<option \$\{i===\(d\|\|0\)\?'selected':''\}>\$\{esc\(o\)\}<\/option>/, file);
  }
  // A label written as markup or with an entity would now show its < or & as text: there is none.
  const marked = [];
  for (const file of ['ui/proto/core.js', 'ui/proto/parity-settings.js', 'ui/look/settings.js', 'ui/wire/settings.js']) {
    const source = read(file);
    for (const m of source.matchAll(/\['sel','[^']*',(?:'[^']*'|[^,\[\]]*),\[([^\]]*)\]/g)) if (/[<&]/.test(m[1])) marked.push(`${file}: ${m[0].slice(0, 80)}`);
    for (const m of source.matchAll(/R\.sel\([^,]+,(\w+),/g)) {
      const table = new RegExp(`(?:const |, ?|\\b)${m[1]}=([^\\n]*)`).exec(source);
      if (table && /^[\[{]/.test(table[1]) && /'[^']*[<&][^']*'/.test(table[1].split(';')[0])) marked.push(`${file}: ${m[1]}`);
    }
  }
  assert.deepEqual(marked, []);
});

test('the JSON painter still colours numbers and leaves an escaped apostrophe whole', async () => {
  const paint = (await openApp()).inside('dvPaint');
  const html = paint(`{"note": "it's 39", "n": 39}\nit's 39`);
  assert.equal(readMarkup(html).text, `{"note": "it's 39", "n": 39}\nit's 39`);
  assert.doesNotMatch(html, /&#<|&amp;#39;/);
  assert.equal(html.split('<span class="dv-n">39</span>').length - 1, 2, 'the number in the value and the bare one, not the one in the entity');
  assert.deepEqual(liveParts(paint(Object.values(HOSTILE).join('\n'))), []);
});
