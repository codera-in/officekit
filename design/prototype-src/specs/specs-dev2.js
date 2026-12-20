// Per-tool specs, batch dev2: Chart a table, Lines, Find, Text transforms and Markdown (Developer utilities).
// Every compute below is self-contained (no outer references), so it can be serialised with toString().

// ---------------------------------------------------------------- shared computes (each self-contained)

// Lines: port of engine_text_tools.line_operations — trim, remove empty, dedupe, sort, then reverse/shuffle, in that order.
const LINES_COMPUTE = (v, text) => {
  text = text || '';
  const SORTS = { 'Off': 'none', 'A to Z': 'asc', 'Z to A': 'desc', 'Natural': 'natural', 'By length': 'length' };
  const sort = SORTS[v.sort] || 'none', then = (v.then || 'Keep').toLowerCase();
  const ignore = Boolean(v.ignoreCase) && (Boolean(v.dedupe) || sort !== 'none');
  let lines = text === '' ? [] : text.split(/\r\n|\r|\n/);
  if (lines.length && lines[lines.length - 1] === '') lines.pop();
  const linesIn = lines.length;
  if (v.trim) lines = lines.map(l => l.trim());
  let removedEmpty = 0, removedDup = 0;
  if (v.removeEmpty) { const kept = lines.filter(l => l.trim()); removedEmpty = lines.length - kept.length; lines = kept; }
  const fold = s => (ignore ? s.toLowerCase() : s);
  if (v.dedupe) { const seen = new Set(); const kept = lines.filter(l => { const k = fold(l); if (seen.has(k)) return false; seen.add(k); return true; }); removedDup = lines.length - kept.length; lines = kept; }
  const cmp = (a, b) => (a < b ? -1 : a > b ? 1 : 0);
  const nat = s => fold(s).split(/(\d+)/).map((p, i) => (p === '' ? null : i % 2 ? [0, Number(p), ''] : [1, 0, p])).filter(Boolean);
  const cmpNat = (a, b) => { const x = nat(a), y = nat(b); for (let i = 0; i < Math.min(x.length, y.length); i++) { const c = cmp(x[i][0], y[i][0]) || cmp(x[i][1], y[i][1]) || cmp(x[i][2], y[i][2]); if (c) return c; } return cmp(x.length, y.length) || cmp(a, b); };
  if (sort === 'natural') lines = [...lines].sort(cmpNat);
  else if (sort === 'length') lines = [...lines].sort((a, b) => cmp(a.length, b.length) || cmp(fold(a), fold(b)) || cmp(a, b));
  else if (sort !== 'none') { lines = [...lines].sort((a, b) => cmp(fold(a), fold(b)) || cmp(a, b)); if (sort === 'desc') lines.reverse(); }
  if (then === 'reverse') lines = [...lines].reverse();
  else if (then === 'shuffle') { lines = [...lines]; for (let i = lines.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [lines[i], lines[j]] = [lines[j], lines[i]]; } }
  const steps = [];
  if (v.trim) steps.push('trim');
  if (v.removeEmpty) steps.push('remove empty');
  if (v.dedupe) steps.push(ignore ? 'remove duplicates (ignore case)' : 'remove duplicates');
  const words = { asc: 'sort A to Z', desc: 'sort Z to A', natural: 'sort naturally', length: 'sort by length' };
  if (words[sort]) steps.push(words[sort]);
  if (then === 'reverse' || then === 'shuffle') steps.push(then);
  const removed = [removedEmpty ? `${removedEmpty} empty` : '', removedDup ? `${removedDup} duplicate${removedDup === 1 ? '' : 's'}` : ''].filter(Boolean);
  return {
    kind: 'text', title: 'Result', text: lines.join('\n'),
    meta: `${linesIn.toLocaleString('en-US')} lines in, ${lines.length.toLocaleString('en-US')} out${removed.length ? ` · removed ${removed.join(' and ')}` : ''}`,
    note: steps.length ? `Applied: ${steps.join(' → ')}` : 'Nothing applied yet. Choose an option.',
    copy: true, download: true,
  };
};

// Find: port of engine_text_tools.replace and .extract (built-in patterns copied from the engine).
const FIND_COMPUTE = (v, text) => {
  text = text || '';
  const BAD = 'The pattern is not valid.';
  if ((v.mode || 'Replace') === 'Replace') {
    if (!text || !v.find) return { kind: 'text', title: 'Result', text: '', meta: '' };
    let source = v.pattern ? v.find : v.find.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    if (v.wholeWords) source = `(?<!\\w)(?:${source})(?!\\w)`;
    let re; try { re = new RegExp(source, v.matchCase ? 'gu' : 'giu'); } catch (e) { return { kind: 'text', title: 'Result', text: '', meta: BAD, error: BAD }; }
    const matches = [...text.matchAll(re)];
    const lines = new Set(matches.map(m => text.slice(0, m.index).split('\n').length)).size;
    const template = v.pattern ? (v.replace || '').replace(/\$\{(\w+)\}/g, '$<$1>') : (v.replace || '').replace(/\$/g, '$$$$');
    const result = text.replace(re, template);
    return { kind: 'text', title: 'Result', text: result, meta: `${matches.length} match${matches.length === 1 ? '' : 'es'} on ${lines} line${lines === 1 ? '' : 's'}`, copy: true, download: true };
  }
  const KINDS = {
    'Emails': /(?<![\w.%+-])[A-Za-z0-9._%+-]{1,64}@[A-Za-z0-9-]{1,63}(?:\.[A-Za-z0-9-]{1,63})*\.[A-Za-z]{2,24}(?!\w)/g,
    'Links': /(?<!\w)(?:https?:\/\/|mailto:|www\.)[^\s<>"'`]+/gi,
    'Phone numbers': /(?<![\w+])\+?\(?\d[\d ().-]{5,40}\d(?!\w)/g,
    'Numbers': /(?<![\w.,])[-+]?\d+(?:[.,]\d+)*(?!\w)/g,
    'Hashtags & mentions': /(?<![\w#@])[#@]\w+/g,
  };
  const kind = v.kind || 'Emails';
  let re = KINDS[kind];
  if (kind === 'My pattern') {
    if (!v.userPattern) return { kind: 'text', title: 'Found', text: '', meta: '' };
    try { re = new RegExp(v.userPattern, 'gu'); } catch (e) { return { kind: 'text', title: 'Found', text: '', meta: BAD, error: BAD }; }
  }
  let values = [...text.matchAll(re)].map(m => m[0]);
  if (kind === 'Links') values = values.map(s => s.replace(/[.,;:!?)\]}'"]+$/, '')).filter(s => !['www', 'mailto', 'http', 'https'].includes(s.toLowerCase().replace(/[:\/.]+$/, '')));
  if (kind === 'Phone numbers') values = values.filter(s => { const d = (s.match(/\d/g) || []).length; return d >= 7 && d <= 15; });
  const distinct = [...new Set(values)];
  let items = v.unique === false ? values : distinct;
  if (v.sort) items = [...items].sort((a, b) => { const x = a.toLowerCase(), y = b.toLowerCase(); return x < y ? -1 : x > y ? 1 : a < b ? -1 : a > b ? 1 : 0; });
  return { kind: 'text', title: 'Found', text: items.join('\n'), meta: `${values.length} found, ${distinct.length} unique`, copy: true, download: true };
};

const FIND_FIELDS = (mode, kind) => [
  { id: 'mode', label: 'Find mode', type: 'seg', options: ['Replace', 'Extract'], default: mode },
  { id: 'find', label: 'Find', type: 'text', placeholder: 'Find', help: 'Up to 4,096 characters', showIf: { field: 'mode', is: 'Replace' } },
  { id: 'replace', label: 'Replace with', type: 'text', placeholder: 'Replace with ($1 for a group)', showIf: { field: 'mode', is: 'Replace' } },
  { id: 'pattern', label: 'Pattern', type: 'toggle', default: false, help: 'Treat Find as a regular expression; $1 and ${name} refer to groups', showIf: { field: 'mode', is: 'Replace' } },
  { id: 'matchCase', label: 'Match case', type: 'toggle', default: false, showIf: { field: 'mode', is: 'Replace' } },
  { id: 'wholeWords', label: 'Whole words', type: 'toggle', default: false, showIf: { field: 'mode', is: 'Replace' } },
  { id: 'kind', label: 'What to extract', type: 'select', options: ['Emails', 'Links', 'Phone numbers', 'Numbers', 'Hashtags & mentions', 'My pattern'], default: kind, showIf: { field: 'mode', is: 'Extract' } },
  { id: 'unique', label: 'Remove duplicates', type: 'toggle', default: true, showIf: { field: 'mode', is: 'Extract' } },
  { id: 'sort', label: 'Sort', type: 'toggle', default: false, showIf: { field: 'mode', is: 'Extract' } },
  { id: 'userPattern', label: 'Pattern', type: 'text', placeholder: 'Pattern, for example \\d{4}', showIf: { field: 'kind', is: 'My pattern' } },
];

const LINES_FIELDS = (p) => [
  { id: 'trim', label: 'Trim spaces', type: 'toggle', default: Boolean(p.trim) },
  { id: 'removeEmpty', label: 'Remove empty lines', type: 'toggle', default: Boolean(p.removeEmpty) },
  { id: 'dedupe', label: 'Remove duplicates', type: 'toggle', default: Boolean(p.dedupe) },
  { id: 'ignoreCase', label: 'ignore case', type: 'toggle', default: false, help: 'Enabled only when removing duplicates or sorting' },
  { id: 'sort', label: 'Sort', type: 'select', options: ['Off', 'A to Z', 'Z to A', 'Natural', 'By length'], default: p.sort || 'Off' },
  { id: 'then', label: 'then', type: 'select', options: ['Keep', 'Reverse', 'Shuffle'], default: p.then || 'Keep' },
];

const LINES_SAMPLE = '  banana\napple\nCherry\n\nbanana\nitem 10\nitem 2\n   \napple\nitem 1  ';

const LINES_BASE = (id, lede, preset, src) => ({
  id,
  src: src || 'assets/officekit-dev-views.js:429-516, officekit/routes/developer.py:299-316, officekit/engines/engine_text_tools.py:206-262',
  lede,
  layout: 'form',
  tabs: null,
  input: { kind: 'text', label: 'Lines', placeholder: 'Type or paste lines', sample: LINES_SAMPLE, hint: 'Up to 1 MiB of text and 200,000 lines' },
  fields: LINES_FIELDS(preset),
  action: null,
  live: true,
  compute: LINES_COMPUTE,
  result: { kind: 'text', title: 'Result', text: '', note: 'Runs on this Mac; nothing is saved.', copy: true, download: true },
  errors: ['Text input is invalid or exceeds supported limits.'],
  custom: null,
});

// ---------------------------------------------------------------- Chart a table

SPEC({
  id: 'data_chart',
  src: 'index.html:2708-2721, assets/officekit-data-workbench.js:996-1050,1100-1190, officekit/routes/data_tables.py:228-318, officekit/engines/engine_data_tables.py:1049-1091',
  lede: 'A bar or line chart of a column counted, summed or averaged by group. Copy it or save it as PNG or SVG.',
  layout: 'form',
  tabs: ['Table', 'Profile', 'Rules', 'Chart'],
  input: {
    kind: 'files',
    accept: ['.csv', '.tsv', '.tab', '.txt', '.xlsx', '.xls', '.json', '.yaml', '.yml'],
    multiple: false,
    zone: 'Paste CSV, TSV, JSON or YAML, or drop a file here',
    hint: 'Clean & explore mode. Up to 50,000 rows and 256 columns. The original file is never changed.',
    sample: [{ name: 'Sales-Q1-2026.csv', meta: '18 rows · 4 columns · 1 KB' }],
  },
  fields: [
    { id: 'kind', label: 'Chart type', type: 'seg', options: ['Bar', 'Line'], default: 'Bar' },
    { id: 'groupBy', label: 'Group by', type: 'select', options: ['Region', 'Month', 'Product', 'Amount'], default: 'Region', help: 'Starts on the first column' },
    { id: 'agg', label: 'Value', type: 'select', options: ['Count of rows', 'Sum of', 'Average of'], default: 'Count of rows' },
    { id: 'column', label: 'Value column', type: 'select', options: ['Region', 'Month', 'Product', 'Amount'], default: 'Amount', help: 'Hidden for Count of rows; starts on the first number column' },
    { id: 'format', label: 'Chart file type', type: 'select', options: ['Save as PNG', 'Save as SVG'], default: 'Save as PNG' },
  ],
  action: null,
  live: true,
  // Port of engine_data_tables.chart over the sample file's rows: rank groups by total, keep 12, pool the rest as Other.
  compute: (v) => {
    const cols = ['Region', 'Month', 'Product', 'Amount'];
    const rows = [
      ['North', '2026-01', 'Desk', '420'], ['North', '2026-02', 'Chair', '135'], ['North', '2026-03', 'Lamp', '48'],
      ['South', '2026-01', 'Chair', '150'], ['South', '2026-01', 'Desk', '395'], ['South', '2026-02', 'Lamp', '52'],
      ['South', '2026-03', 'Desk', '410'], ['East', '2026-01', 'Lamp', '45'], ['East', '2026-02', 'Desk', '430'],
      ['East', '2026-02', 'Chair', '140'], ['East', '2026-03', 'Chair', '128'], ['East', '2026-03', 'Lamp', '55'],
      ['West', '2026-01', 'Desk', '405'], ['West', '2026-02', 'Chair', '142'], ['West', '2026-03', 'Desk', '415'],
      ['West', '2026-03', 'Lamp', '50'], ['North', '2026-03', 'Chair', '138'], ['', '2026-02', 'Lamp', '47'],
    ];
    const agg = { 'Count of rows': 'count', 'Sum of': 'sum', 'Average of': 'mean' }[v.agg] || 'count';
    const g = cols.indexOf(v.groupBy || 'Region'), c = cols.indexOf(v.column || 'Amount');
    const groups = new Map();
    for (const row of rows) {
      const label = row[g].trim() === '' ? '(blank)' : row[g].trim();
      if (!groups.has(label)) groups.set(label, []);
      if (agg === 'count') { groups.get(label).push(1); continue; }
      const cell = row[c].trim();
      if (cell === '') continue;
      const n = Number(cell.replace(/,/g, ''));
      if (!Number.isFinite(n)) return { kind: 'chart', chart: (v.kind || 'Bar').toLowerCase(), items: [], error: 'The value column must hold numbers for this summary.', note: 'The value column must hold numbers for this summary.' };
      groups.get(label).push(n);
    }
    const total = vals => (agg === 'mean' ? (vals.length ? vals.reduce((a, b) => a + b, 0) / vals.length : 0) : vals.reduce((a, b) => a + b, 0));
    const ranked = [...groups.entries()].sort((a, b) => total(b[1]) - total(a[1]));
    let kept = ranked.slice(0, 12); const rest = ranked.slice(12);
    if ((v.kind || 'Bar') === 'Line') {
      const numeric = kept.every(([l]) => l === '(blank)' || Number.isFinite(Number(l)));
      kept = [...kept].sort((a, b) => (a[0] === '(blank)') - (b[0] === '(blank)') || (numeric ? Number(a[0]) - Number(b[0]) : a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0));
    }
    const items = kept.map(([label, vals]) => [label, Math.round(total(vals) * 100) / 100]);
    const other = rest.length ? total(rest.flatMap(([, vals]) => vals)) : null;
    return {
      kind: 'chart', chart: (v.kind || 'Bar').toLowerCase(), title: 'Sales-Q1-2026-chart', items,
      note: other !== null ? `Showing the ${items.length} largest groups; ${rest.length} more are grouped as Other (${other}). Uses the rows after steps and filter.` : 'Uses the rows after steps and filter.',
      copy: true, download: true,
    };
  },
  result: {
    kind: 'chart', chart: 'bar', title: 'Sales-Q1-2026-chart',
    items: [['East', 5], ['North', 4], ['South', 4], ['West', 4], ['(blank)', 1]],
    note: 'Uses the rows after steps and filter. At most 12 bars; the rest are grouped as Other. Bar buttons: Download chart (primary), Copy image.',
    copy: true, download: true,
  },
  errors: ['The value column must hold numbers for this summary.', 'This table is no longer open. Choose the file again.'],
  custom: null,
});

// ---------------------------------------------------------------- Lines

SPEC(LINES_BASE('text_lines', 'Trim, remove empty lines and duplicates, sort, then reverse or shuffle, always in that order.', {}));
SPEC(LINES_BASE('text_dedupe_lines', 'Remove repeated lines, keeping the first of each. Tick ignore case to treat Apple and apple as the same.', { dedupe: true }));
SPEC(LINES_BASE('text_sort_lines', 'Sort lines A to Z; switch to Z to A, Natural (item 2 before item 10) or By length.', { sort: 'A to Z' }));
SPEC(LINES_BASE('text_reverse_lines', 'Reverse the order of the lines, after any trim, clean-up or sort you choose.', { then: 'Reverse' }));
SPEC(LINES_BASE('text_shuffle_lines', 'Put the lines in a random order; each change shuffles again.', { then: 'Shuffle' }));
SPEC(LINES_BASE('text_trim_lines', 'Strip spaces and tabs from the start and end of every line.', { trim: true }));
SPEC(LINES_BASE('text_remove_empty_lines', 'Drop empty lines, including lines that hold only spaces.', { removeEmpty: true }));

// ---------------------------------------------------------------- Find

const FIND_SRC = 'assets/officekit-dev-views.js:518-631, officekit/routes/developer.py:319-351, officekit/engines/engine_text_tools.py:265-369, officekit/engines/engine_patterns.py:17-24';
const FIND_SAMPLE = 'Hi team, the Q3 review moved to 14 Oct. Send notes to dana.reyes@example.com or ops@example.org.\nAgenda: https://intranet.example.com/q3-review, and the deck at www.example.net/decks/q3.\nCall +44 20 7946 0958 or (415) 555-0132 if you cannot join. Budget is 12,500 for #q3review; cc @sam.\nReminder: dana.reyes@example.com owns the follow-ups.';

SPEC({
  id: 'text_find', src: FIND_SRC,
  lede: 'Replace words or a pattern, or list every email, link, phone number, number or tag in a text.',
  layout: 'form', tabs: null,
  input: { kind: 'text', label: 'Text', placeholder: 'Type or paste text', sample: FIND_SAMPLE, hint: 'Up to 1 MiB of text' },
  fields: FIND_FIELDS('Replace', 'Emails'),
  action: null, live: true, compute: FIND_COMPUTE,
  result: { kind: 'text', title: 'Result', text: '', note: 'Replace shows the matches highlighted above the result. Runs on this Mac; nothing is saved.', copy: true, download: true },
  errors: ['The pattern is not valid.', 'The pattern took too long. Simplify it and try again.'],
  custom: null,
});

SPEC({
  id: 'text_find_replace', src: FIND_SRC,
  lede: 'Replace words or a pattern everywhere in a text, with match case, whole words and $1 groups.',
  layout: 'form', tabs: null,
  input: { kind: 'text', label: 'Text', placeholder: 'Type or paste text', sample: FIND_SAMPLE, hint: 'Up to 1 MiB of text' },
  fields: FIND_FIELDS('Replace', 'Emails').map(f => (f.id === 'find' ? { ...f, default: 'q3' } : f.id === 'replace' ? { ...f, default: 'Q3' } : f)),
  action: null, live: true, compute: FIND_COMPUTE,
  result: { kind: 'text', title: 'Result', text: '', note: 'Matches are highlighted above the result; the first 10,000 are highlighted on long texts.', copy: true, download: true },
  errors: ['The pattern is not valid.', 'The pattern took too long. Simplify it and try again.'],
  custom: null,
});

SPEC({
  id: 'text_extract_emails', src: FIND_SRC,
  lede: 'List every email address in a text, without duplicates.',
  layout: 'form', tabs: null,
  input: { kind: 'text', label: 'Text', placeholder: 'Type or paste text', sample: FIND_SAMPLE, hint: 'Up to 1 MiB of text' },
  fields: FIND_FIELDS('Extract', 'Emails'),
  action: null, live: true, compute: FIND_COMPUTE,
  result: { kind: 'text', title: 'Found', text: '', note: 'Copy button reads Copy list in Extract.', copy: true, download: true },
  errors: ['Text input is invalid or exceeds supported limits.'],
  custom: null,
});

SPEC({
  id: 'text_extract_links', src: FIND_SRC,
  lede: 'List every web link in a text (http, https, mailto and www.), without duplicates.',
  layout: 'form', tabs: null,
  input: { kind: 'text', label: 'Text', placeholder: 'Type or paste text', sample: FIND_SAMPLE, hint: 'Up to 1 MiB of text' },
  fields: FIND_FIELDS('Extract', 'Links'),
  action: null, live: true, compute: FIND_COMPUTE,
  result: { kind: 'text', title: 'Found', text: '', note: 'Trailing punctuation such as a full stop or bracket is left off each link.', copy: true, download: true },
  errors: ['Text input is invalid or exceeds supported limits.'],
  custom: null,
});

SPEC({
  id: 'text_extract_phones', src: FIND_SRC,
  lede: 'List every phone number of 7 to 15 digits in a text.',
  layout: 'form', tabs: null,
  input: { kind: 'text', label: 'Text', placeholder: 'Type or paste text', sample: FIND_SAMPLE, hint: 'Up to 1 MiB of text' },
  fields: FIND_FIELDS('Extract', 'Phone numbers'),
  action: null, live: true, compute: FIND_COMPUTE,
  result: { kind: 'text', title: 'Found', text: '', note: 'Numbers are listed as written; nothing is reformatted.', copy: true, download: true },
  errors: ['Text input is invalid or exceeds supported limits.'],
  custom: null,
});

// ---------------------------------------------------------------- Text view transformations

const TEXT_SRC = 'assets/officekit-dev-views.js:34-47,340-427, officekit/routes/developer.py:289-296, officekit/engines/engine_text_tools.py:113-189';
const TEXT_NOTE = 'The Text view shows counts, nine case styles and five transformation rows (Slug, Without HTML tags, Straight quotes, Smart quotes, Single spaces), each with its own Copy link. The bar holds one button, Copy counts.';

SPEC({
  id: 'text_slug', src: TEXT_SRC,
  lede: 'Turn a title into a lowercase, hyphenated slug for a link or a file name.',
  layout: 'form', tabs: null,
  input: { kind: 'text', label: 'Text', placeholder: 'Type or paste text', sample: 'Café Opening Hours — Winter 2026 (Updated!)', hint: 'Up to 1 MiB of text' },
  fields: [{ id: 'locale', label: 'Language for casing', type: 'select', options: ['Standard', 'Turkish', 'Azeri'], default: 'Standard', help: 'Changes the case rows only, not the slug' }],
  action: null, live: true,
  compute: (v, text) => {
    const slug = (text || '').normalize('NFKD').replace(/[̀-ͯ᪰-᫿᷀-᷿⃐-⃿︠-︯]/g, '')
      .replace(/[^\x00-\x7f]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');
    return { kind: 'kv', items: [['Slug', slug]], note: 'Accents are folded to plain letters; other characters become hyphens.', copy: true, download: false };
  },
  result: { kind: 'kv', items: [['Slug', 'cafe-opening-hours-winter-2026-updated']], note: TEXT_NOTE, copy: true, download: false },
  errors: ['Text input is invalid or exceeds supported limits.'],
  custom: null,
});

SPEC({
  id: 'text_strip_html', src: TEXT_SRC,
  lede: 'The plain text of some HTML, with entities decoded. Nothing in it is loaded or run.',
  layout: 'form', tabs: null,
  input: { kind: 'text', label: 'Text', placeholder: 'Type or paste text', sample: '<h2>Opening hours</h2>\n<p>We are open <strong>Monday&nbsp;to&nbsp;Friday</strong>, 9&ndash;5.</p>\n<ul><li>Saturday: 10&ndash;2</li><li>Sunday: closed</li></ul>\n<script>track()<\/script><!-- note -->', hint: 'Up to 1 MiB of text' },
  fields: [],
  action: null, live: true,
  // ponytail: regex port of the lxml walk in _strip_html; good for ordinary markup, not for malformed nesting.
  compute: (v, text) => {
    let s = (text || '').replace(/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/g, '');
    s = s.replace(/<!--[\s\S]*?-->/g, '').replace(/<(script|style|template|noscript|head|title|iframe|object)\b[\s\S]*?<\/\1\s*>/gi, '');
    s = s.replace(/<\/?(p|div|h[1-6]|ul|ol|table|blockquote|pre|section|article|header|footer|main|aside|nav|figure|form|dl|hr)\b[^>]*>/gi, '\n\n');
    s = s.replace(/<(li|tr|dt|dd|br|caption)\b[^>]*>/gi, '\n').replace(/<[^>]+>/g, '');
    const named = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', ndash: '–', mdash: '—', hellip: '…', copy: '©', rsquo: '’', lsquo: '‘', ldquo: '“', rdquo: '”' };
    s = s.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (m, e) => (e[0] === '#' ? String.fromCodePoint(e[1].toLowerCase() === 'x' ? parseInt(e.slice(2), 16) : Number(e.slice(1))) : named[e.toLowerCase()] ?? m));
    s = s.replace(/[ \t]+\n/g, '\n').replace(/\n{3,}/g, '\n\n').trim();
    return { kind: 'text', title: 'Without HTML tags', text: s, copy: true, download: false };
  },
  result: { kind: 'text', title: 'Without HTML tags', text: 'Opening hours\n\nWe are open Monday to Friday, 9–5.\n\nSaturday: 10–2\nSunday: closed', note: TEXT_NOTE, copy: true, download: false },
  errors: ['Text input is invalid or exceeds supported limits.'],
  custom: null,
});

SPEC({
  id: 'text_smart_quotes', src: TEXT_SRC,
  lede: 'Switch between curly and straight quotes, and collapse repeated spaces to one.',
  layout: 'form', tabs: null,
  input: { kind: 'text', label: 'Text', placeholder: 'Type or paste text', sample: 'She said, "It\'s ready."  The  report\'s on the ‘shared’ drive.', hint: 'Up to 1 MiB of text' },
  fields: [],
  action: null, live: true,
  compute: (v, text) => {
    const straight = (text || '').replace(/[‘’‚‛]/g, "'").replace(/[“”„‟]/g, '"');
    const opening = ' \t\n\r([{<-–—/ ';
    let smart = '', prev = '';
    for (const ch of straight) {
      if (ch === '"' || ch === "'") { const open = prev === '' || opening.includes(prev); smart += ch === '"' ? (open ? '“' : '”') : (open ? '‘' : '’'); } else smart += ch;
      prev = ch;
    }
    const single = (text || '').replace(/[ \t   -   　]+/g, ' ');
    return { kind: 'kv', items: [['Smart quotes', smart], ['Straight quotes', straight], ['Single spaces', single]], copy: true, download: false };
  },
  result: { kind: 'kv', items: [['Smart quotes', 'She said, “It’s ready.”  The  report’s on the ‘shared’ drive.'], ['Straight quotes', 'She said, "It\'s ready."  The  report\'s on the \'shared\' drive.'], ['Single spaces', 'She said, "It\'s ready." The report\'s on the ‘shared’ drive.']], note: TEXT_NOTE, copy: true, download: false },
  errors: ['Text input is invalid or exceeds supported limits.'],
  custom: null,
});

SPEC({
  id: 'text_placeholder', src: 'assets/officekit-dev-views.js:36-47,357-376',
  lede: 'Insert 1, 3, 5 or 10 paragraphs of placeholder text into the Text view.',
  layout: 'form', tabs: null,
  input: { kind: 'none', hint: 'Shown only while the Text box is empty: an "Insert placeholder text" link and a paragraph count. Nothing is requested; the text is fixed.' },
  fields: [{ id: 'paragraphs', label: 'How many paragraphs', type: 'select', options: ['1 paragraph', '3 paragraphs', '5 paragraphs', '10 paragraphs'], default: '3 paragraphs' }],
  action: 'Insert placeholder text',
  live: false,
  compute: (v) => {
    const base = [
      'Lorem ipsum dolor sit amet, consectetur adipiscing elit, sed do eiusmod tempor incididunt ut labore et dolore magna aliqua. Ut enim ad minim veniam, quis nostrud exercitation ullamco laboris nisi ut aliquip ex ea commodo consequat.',
      'Duis aute irure dolor in reprehenderit in voluptate velit esse cillum dolore eu fugiat nulla pariatur. Excepteur sint occaecat cupidatat non proident, sunt in culpa qui officia deserunt mollit anim id est laborum.',
      'Curabitur pretium tincidunt lacus. Nulla gravida orci a odio. Nullam varius, turpis et commodo pharetra, est eros bibendum elit, nec luctus magna felis sollicitudin mauris. Integer in mauris eu nibh euismod gravida.',
      'Praesent dapibus, neque id cursus faucibus, tortor neque egestas augue, eu vulputate magna eros eu erat. Aliquam erat volutpat. Nam dui mi, tincidunt quis, accumsan porttitor, facilisis luctus, metus.',
      'Phasellus ultrices nulla quis nibh. Quisque a lectus. Donec consectetuer ligula vulputate sem tristique cursus. Nam nulla quam, gravida non, commodo a, sodales sit amet, nisi.',
    ];
    const n = parseInt(v.paragraphs || '3', 10) || 3;
    const text = Array.from({ length: n }, (_, i) => base[i % base.length]).join('\n\n');
    return { kind: 'text', title: 'Text', text, meta: `${n} paragraph${n === 1 ? '' : 's'} · ${text.split(/\s+/).length} words`, note: 'The text goes into the Text box, and counts, cases and transformations appear beside it.', copy: true, download: false };
  },
  result: { kind: 'text', title: 'Text', text: '', copy: true, download: false },
  errors: [],
  custom: null,
});

// ---------------------------------------------------------------- Markdown

const MD_SRC = 'assets/officekit-markdown-view.js:1-504, officekit/routes/developer.py:440-495, officekit/engines/engine_markdown.py:885-1144';
const MD_SAMPLE = '# Release notes\n\nVersion **2.4** adds offline export and fixes *three* bugs.\n\n## What is new\n\n- Export to PDF\n- Faster search, see [the docs](https://docs.example.com/search)\n\n## Fixes\n\n### Sync\n\nThe `retry` timer no longer resets.\n\n```js\nretry({ delay: 500 });\n```\n\n> Thanks to everyone who reported it.\n';
const MD_NOTES = [
  'Split view: left is a Write Markdown / Paste HTML switch over the editor (drop a .md, .markdown or .txt file up to 4 MiB; "Open file…" link in the file bar); right is Preview / HTML / Outline tabs.',
  'File bar shows the file name (Untitled.md), a dot for unsaved changes, and the word count with minutes to read (200 words a minute).',
  'Preview is rebuilt as you type (200 ms); links open in the browser only on ⌘-click, images show as [Image: alt] labels and are never loaded.',
  'HTML tab shows the escaped HTML; a Full page tick wraps it in a whole page with a title and simple styles.',
  'Outline tab lists the headings (click one to jump to its line) and has a levels select (Level 2, Levels 2 to 3, Levels 2 to 4) with an "Insert table of contents" link.',
  'Bar: Copy (copies the Markdown, or the HTML on the HTML tab), Download… (dialog: HTML page or PDF; PDF has page size A4/US Letter, margins Narrow 15 / Normal 20 / Wide 30 mm, Page numbers, Table of contents, File name) and Save .md (primary).',
  'Shortcuts: ⌘B bold, ⌘I italic, ⌘K link, ⌘⇧7 numbered list, ⌘⇧8 bulleted list. The draft lives in memory only; quitting with changes asks first.',
];

// Compact port of engine_markdown.to_html: ATX headings with anchors, paragraphs, lists, fenced code, quotes, rules, inline spans.
// ponytail: no setext headings, nested lists, tables-as-plain or indented code; the engine handles those.
const MD_HTML_COMPUTE = (v, text) => {
  const esc = s => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#x27;');
  const inline = s => esc(s).replace(/`([^`]+)`/g, '<code>$1</code>').replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>').replace(/\*([^*]+)\*/g, '<em>$1</em>')
    .replace(/\[([^\]]+)\]\(((?:https?|mailto):[^)\s]+)\)/g, '<a href="$2">$1</a>');
  const seen = {}; const anchor = t => { const b = t.toLowerCase().replace(/[^\p{L}\p{N}_\s-]/gu, '').trim().replace(/[\s-]+/g, '-').replace(/^-+|-+$/g, '') || 'section'; const n = seen[b] || 0; seen[b] = n + 1; return n ? `${b}-${n}` : b; };
  const lines = (text || '').split('\n'); const out = []; let words = 0; let i = 0;
  const count = s => { words += (s.match(/[\p{L}\p{N}_]+(?:['’-][\p{L}\p{N}_]+)*/gu) || []).length; };
  while (i < lines.length) {
    const line = lines[i];
    let m;
    if (!line.trim()) { i++; continue; }
    if ((m = line.match(/^ {0,3}(`{3,}|~{3,})\s*([^\s`]*)/))) { const body = []; i++; while (i < lines.length && !lines[i].startsWith(m[1])) body.push(lines[i++]); i++; out.push(`<pre><code${m[2] ? ` class="language-${esc(m[2])}"` : ''}>${esc(body.join('\n'))}</code></pre>`); continue; }
    if ((m = line.match(/^ {0,3}(#{1,6})\s+(.*?)(?:\s+#+)?\s*$/))) { const t = m[2].replace(/[*`]/g, ''); count(t); out.push(`<h${m[1].length} id="${esc(anchor(t))}">${inline(m[2])}</h${m[1].length}>`); i++; continue; }
    if (/^ {0,3}([-*_])(?:\s*\1){2,}\s*$/.test(line)) { out.push('<hr>'); i++; continue; }
    if ((m = line.match(/^ {0,3}([-+*]|\d{1,9}[.)])\s+/))) {
      const ordered = /\d/.test(m[1]); const start = ordered ? parseInt(m[1], 10) : 1; const items = [];
      while (i < lines.length && (m = lines[i].match(/^ {0,3}(?:[-+*]|\d{1,9}[.)])\s+(.*)$/))) { count(m[1]); const task = m[1].match(/^\[([ xX])\]\s+(.*)$/); items.push(`<li>${task ? `<input type="checkbox" disabled${task[1] !== ' ' ? ' checked' : ''}> ` : ''}<p>${inline(task ? task[2] : m[1])}</p></li>`); i++; }
      out.push([ordered ? (start !== 1 ? `<ol start="${start}">` : '<ol>') : '<ul>', ...items, ordered ? '</ol>' : '</ul>'].join('\n')); continue;
    }
    if (/^ {0,3}>/.test(line)) { const body = []; while (i < lines.length && /^ {0,3}>/.test(lines[i])) body.push(lines[i++].replace(/^ {0,3}> ?/, '')); const p = body.join(' ').trim(); count(p); out.push(`<blockquote>\n<p>${inline(p)}</p>\n</blockquote>`); continue; }
    const para = []; while (i < lines.length && lines[i].trim() && !/^ {0,3}(#{1,6}\s|>|[-+*]\s|\d{1,9}[.)]\s|`{3,}|~{3,})/.test(lines[i])) para.push(lines[i++].trim());
    const p = para.join('\n'); count(p); out.push(`<p>${inline(p)}</p>`);
  }
  const minutes = words ? Math.ceil(words / 200) : 0;
  return { kind: 'text', title: 'HTML', text: out.join('\n'), meta: minutes ? `${words} words · ${minutes} min read` : `${words} words`, copy: true, download: true };
};

SPEC({
  id: 'markdown_editor', src: MD_SRC,
  lede: 'Write Markdown with a live preview, outline and table of contents. Save .md, or download a web page or a PDF.',
  layout: 'form',
  tabs: ['Preview', 'HTML', 'Outline'],
  input: { kind: 'text', label: 'Markdown', placeholder: 'Start typing, or drop a .md or .txt file', sample: MD_SAMPLE, accept: ['.md', '.markdown', '.txt'], hint: 'Files up to 4 MiB; the preview stops at 1 MiB of text' },
  fields: [
    { id: 'input', label: 'Input', type: 'seg', options: ['Write Markdown', 'Paste HTML'], default: 'Write Markdown' },
    { id: 'fullPage', label: 'Full page', type: 'toggle', default: false, help: 'On the HTML tab' },
    { id: 'levels', label: 'Table of contents levels', type: 'select', options: ['Level 2', 'Levels 2 to 3', 'Levels 2 to 4'], default: 'Levels 2 to 3', help: 'On the Outline tab' },
  ],
  action: 'Save .md',
  live: true,
  compute: null,
  result: {
    kind: 'report', title: 'Untitled.md', meta: '42 words · 1 min read',
    sections: [
      { h: 'Preview', items: [['Heading 1', 'Release notes'], ['Paragraph', 'Version 2.4 adds offline export and fixes three bugs.'], ['List', 'Export to PDF · Faster search, see the docs'], ['Code', 'retry({ delay: 500 });']] },
      { h: 'Outline', items: [['H1', 'Release notes'], ['H2', 'What is new'], ['H2', 'Fixes'], ['H3', 'Sync']] },
    ],
    note: 'Runs on this Mac; the draft is kept only while OfficeKit is open. Images are not loaded.',
    copy: true, download: true,
  },
  errors: ['Markdown input is invalid or exceeds supported limits.', 'Choose a .md, .markdown or .txt file.'],
  custom: null,
  customNotes: MD_NOTES,
});

SPEC({
  id: 'markdown_to_html', src: MD_SRC,
  lede: 'The escaped HTML of a Markdown document, to copy, or to download as a web page.',
  layout: 'form',
  tabs: ['Preview', 'HTML', 'Outline'],
  input: { kind: 'text', label: 'Markdown', placeholder: 'Start typing, or drop a .md or .txt file', sample: MD_SAMPLE, accept: ['.md', '.markdown', '.txt'], hint: 'Files up to 4 MiB; the preview stops at 1 MiB of text' },
  fields: [{ id: 'fullPage', label: 'Full page', type: 'toggle', default: false, help: 'Wraps the HTML in a whole page with a title and simple styles' }],
  action: null,
  live: true,
  compute: MD_HTML_COMPUTE,
  result: { kind: 'text', title: 'HTML', text: '', note: 'Opens on the HTML tab. Copy copies exactly what the tab shows; Download… saves an HTML page or a PDF; Save .md is the third button.', copy: true, download: true },
  errors: ['Markdown input is invalid or exceeds supported limits.', 'The preview stops at 1 MiB of text. Shorten the document to see it.'],
  custom: null,
  customNotes: MD_NOTES,
});

SPEC({
  id: 'html_to_markdown', src: MD_SRC + ', officekit/engines/engine_markdown.py:692-890',
  lede: 'Paste HTML and get Markdown. Scripts, styles, forms and comments are removed.',
  layout: 'form',
  tabs: ['Preview', 'HTML', 'Outline'],
  input: {
    kind: 'text', label: 'HTML to convert', placeholder: 'Paste HTML here',
    sample: '<h1>Team handbook</h1>\n<p>Read this <strong>before</strong> your first day. See <a href="https://intranet.example.com/it">IT setup</a>.</p>\n<ul><li>Laptop</li><li>Badge</li></ul>\n<script>analytics()<\/script><style>p{color:red}</style><style>h1{margin:0}</style>\n<form><input name="q"></form>',
    hint: 'Opens with the Paste HTML switch on. Up to 1 MiB.',
  },
  fields: [{ id: 'input', label: 'Input', type: 'seg', options: ['Write Markdown', 'Paste HTML'], default: 'Paste HTML' }],
  action: 'Use in editor',
  live: false,
  compute: null,
  result: {
    kind: 'text', title: 'Markdown',
    text: '# Team handbook\n\nRead this **before** your first day. See [IT setup](https://intranet.example.com/it).\n\n- Laptop\n- Badge',
    meta: 'Converted. Removed 1 script, 2 styles, 1 form.',
    note: '"Use in editor" is a link under the HTML box; the Markdown replaces the draft (it asks first if the draft has unsaved changes), then the preview updates.',
    copy: true, download: true,
  },
  errors: ['Markdown input is invalid or exceeds supported limits.'],
  custom: null,
  customNotes: MD_NOTES,
});

SPEC({
  id: 'markdown_toc', src: MD_SRC + ', officekit/engines/engine_markdown.py:1037-1067',
  lede: 'Insert or update a linked table of contents built from the headings.',
  layout: 'form',
  tabs: ['Preview', 'HTML', 'Outline'],
  input: { kind: 'text', label: 'Markdown', placeholder: 'Start typing, or drop a .md or .txt file', sample: MD_SAMPLE, hint: 'Inserted at the cursor; an existing <!-- toc --> … <!-- /toc --> block is replaced instead' },
  fields: [{ id: 'levels', label: 'Table of contents levels', type: 'select', options: ['Level 2', 'Levels 2 to 3', 'Levels 2 to 4'], default: 'Levels 2 to 3' }],
  action: 'Insert table of contents',
  live: false,
  // Port of engine_markdown.insert_toc; the prototype puts the cursor after a leading H1 line.
  compute: (v, text) => {
    const md = text || '';
    if (!md.trim()) return { kind: 'text', title: 'Markdown', text: '', meta: 'Write or open some Markdown first.', error: 'Write or open some Markdown first.' };
    const [low, high] = { 'Level 2': [2, 2], 'Levels 2 to 3': [2, 3], 'Levels 2 to 4': [2, 4] }[v.levels || 'Levels 2 to 3'];
    const seen = {}; const lines = ['<!-- toc -->']; let fence = null;
    for (const line of md.split('\n')) {
      const f = line.match(/^ {0,3}(`{3,}|~{3,})/); if (f) { fence = fence ? (line.trim().startsWith(fence) ? null : fence) : f[1]; continue; }
      const m = !fence && line.match(/^ {0,3}(#{1,6})\s+(.*?)(?:\s+#+)?\s*$/); if (!m) continue;
      const t = m[2].replace(/\*\*|[*_`]/g, '');
      const b = t.toLowerCase().replace(/[^\p{L}\p{N}_\s-]/gu, '').trim().replace(/[\s-]+/g, '-').replace(/^-+|-+$/g, '') || 'section';
      const n = seen[b] || 0; seen[b] = n + 1; const a = n ? `${b}-${n}` : b;
      const level = m[1].length; if (level < low || level > high) continue;
      lines.push(`${'  '.repeat(level - low)}- [${t.replace(/([\\[\]])/g, '\\$1')}](#${a})`);
    }
    lines.push('<!-- /toc -->'); const block = lines.join('\n');
    const existing = md.match(/<!-- toc -->[\s\S]*?<!-- \/toc -->/);
    if (existing) return { kind: 'text', title: 'Markdown', text: md.replace(existing[0], block), meta: 'Table of contents updated.', copy: true, download: true };
    const first = md.match(/^# .*\n/); const pos = first ? first[0].length : 0;
    const before = md.slice(0, pos), after = md.slice(pos);
    const prefix = before === '' || before.endsWith('\n\n') ? '' : before.endsWith('\n') ? '\n' : '\n\n';
    const suffix = after === '' ? '\n' : after.startsWith('\n\n') ? '' : after.startsWith('\n') ? '\n' : '\n\n';
    return { kind: 'text', title: 'Markdown', text: `${before}${prefix}${block}${suffix}${after}`, meta: 'Table of contents inserted.', copy: true, download: true };
  },
  result: { kind: 'text', title: 'Markdown', text: '', note: 'Opens on the Outline tab with the levels select and the "Insert table of contents" link (a link, not a bar button). Running it again updates the block in place.', copy: true, download: true },
  errors: ['Write or open some Markdown first.', 'Markdown input is invalid or exceeds supported limits.'],
  custom: null,
  customNotes: MD_NOTES,
});

// ---------------------------------------------------------------- Merged pages
// Today these ids open one merged page each, with a preset (officekit-slice-developer.js:6-31). Their screens are
// drawn in proto/parity-fix-dev.js: Developer utilities (11 views), Spreadsheet & Data Converter, Network diagnostics, Compare › Text.
[['devutil', ['developer_utilities', 'devtools_format', 'url_codec', 'jwt_inspector', 'timestamp_converter', 'uuid_generator', 'text_metrics', 'text_case',
    'text_lines', 'text_dedupe_lines', 'text_sort_lines', 'text_reverse_lines', 'text_shuffle_lines', 'text_trim_lines', 'text_remove_empty_lines',
    'text_find', 'text_find_replace', 'text_extract_emails', 'text_extract_links', 'text_extract_phones', 'text_slug', 'text_strip_html', 'text_smart_quotes', 'text_placeholder']],
 ['markdown', ['markdown_editor', 'markdown_to_html', 'html_to_markdown', 'markdown_toc']],
 ['dataconv', ['data_converter', 'data_clean_explore', 'data_profile', 'data_duplicates', 'data_validate', 'data_chart']],
 ['network', ['network_diagnostics', 'network_dns', 'network_ping', 'network_interfaces']],
 ['cmptext', ['json_compare', 'text_diff']]
].forEach(([custom, ids]) => ids.forEach(id => { if (SPECS[id]) SPECS[id].custom = custom; }));
