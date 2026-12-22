// OfficeKit prototype specs: Developer & network batch 1 (dev1). Written from the real code (read only).
// compute returning null means "this case runs only in the app; show the sample result".
// Two-text tools (json_compare, text_diff) accept text as [original, changed] or { a, b }.

// ---------------------------------------------------------------- Spreadsheet & Data Converter
SPEC({
  id: "data_converter",
  src: "index.html:2708-2720, assets/officekit-slice-developer.js:1521-1556,2145-2195, officekit/engines/engine_file_converter.py:522-552,1069",
  lede: "Convert CSV, TSV, Excel, JSON and YAML as you paste or choose a file; the original file is never changed.",
  layout: "form",
  tabs: ["Convert", "Clean & explore"],
  input: {
    kind: "text",
    accept: [".csv", ".tsv", ".tab", ".txt", ".xlsx", ".xls", ".json", ".yaml", ".yml"],
    placeholder: "Paste CSV, TSV, JSON or YAML, or drop a file here",
    hint: "Choose file… or ⌘O · pasted text up to 1 MiB, files up to 64 MiB · Excel files show a Worksheet menu",
    sample: [{ name: "team-budget.xlsx", meta: "2 worksheets · 48 KB" }, { name: "contacts.csv", meta: "312 rows · 21 KB" }]
  },
  fields: [
    { id: "from", label: "From", type: "select", options: ["Detect", "CSV", "TSV", "JSON", "YAML", "Excel", "Excel 97–2004"], default: "Detect", help: "Excel options are picked for you when you choose an Excel file" },
    { id: "to", label: "To", type: "select", options: ["JSON", "CSV", "TSV", "Excel", "YAML", "HTML", "SQL"], default: "JSON" }
  ],
  action: null,
  live: true,
  compute: (values, text) => {
    const src = String(text ?? '');
    const t = src.trimStart();
    if (!t) return null;
    const first = t.split(/\r?\n/, 1)[0];
    let from = { CSV: 'csv', TSV: 'tsv', JSON: 'json', YAML: 'yaml' }[values.from] || null;
    if (!from) from = /^[{[]/.test(t) ? 'json' : first.includes('\t') ? 'tsv' : (/^(?:---\s*$|- |[\w"' -]+:\s)/m.test(t) && !first.includes(',')) ? 'yaml' : 'csv';
    const to = { JSON: 'json', CSV: 'csv', TSV: 'tsv' }[values.to];
    if (!to || (from !== 'csv' && from !== 'tsv')) return null; // other pairs run in the app
    const delim = from === 'tsv' ? '\t' : ',';
    const rows = []; let row = [], field = '', quoted = false;
    for (let i = 0; i < src.length; i += 1) {
      const c = src[i];
      if (quoted) { if (c === '"' && src[i + 1] === '"') { field += '"'; i += 1; } else if (c === '"') quoted = false; else field += c; }
      else if (c === '"' && field === '') quoted = true;
      else if (c === delim) { row.push(field); field = ''; }
      else if (c === '\n' || c === '\r') { if (c === '\r' && src[i + 1] === '\n') i += 1; row.push(field); rows.push(row); row = []; field = ''; }
      else field += c;
    }
    if (field !== '' || row.length) { row.push(field); rows.push(row); }
    const [header, ...body] = rows;
    if (!header || !body.length) return { kind: 'text', title: '✕ Not converted', text: 'This table has no rows.' };
    const kinds = header.map((_, col) => {
      const vals = body.map(r => r[col] ?? '').filter(v => v !== '');
      if (!vals.length || vals.some(v => !/^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?$/.test(v) || /^[+-]?0\d+$/.test(v) || v.replace(/[^0-9]/g, '').replace(/^0+/, '').length > 15)) return 'text';
      return vals.length === body.length && vals.every(v => /^[+-]?\d+$/.test(v)) ? 'int' : 'float';
    });
    const cell = (v, k) => { v = v ?? ''; if (k === 'text') return { s: v }; if (v === '') return { n: null }; const n = Number(v); return { n: k === 'float' && Number.isInteger(n) ? n.toFixed(1) : String(n) }; };
    if (to === 'json') {
      const rec = r => '  {\n' + header.map((h, c) => { const v = cell(r[c], kinds[c]); return `    ${JSON.stringify(h)}:${'s' in v ? JSON.stringify(v.s).replace(/\//g, '\\/') : v.n === null ? 'null' : v.n}`; }).join(',\n') + '\n  }';
      const out = `[\n${body.map(rec).join(',\n')}\n]`;
      return { kind: 'text', title: 'converted.json', meta: `${body.length} ${body.length === 1 ? 'row' : 'rows'} · ${header.length} columns`, text: out, copy: true, download: true };
    }
    const d = to === 'tsv' ? '\t' : ',';
    const q = s => (/["\n\r]/.test(s) || s.includes(d) ? `"${s.replace(/"/g, '""')}"` : s);
    const out = [header.map(q).join(d), ...body.map(r => header.map((_, c) => { const v = cell(r[c], kinds[c]); return q('s' in v ? v.s : v.n === null ? '' : v.n); }).join(d))].join('\n') + '\n';
    return { kind: 'text', title: `converted.${to}`, meta: `${body.length} ${body.length === 1 ? 'row' : 'rows'} · ${header.length} columns`, text: out, copy: true, download: true };
  },
  result: {
    kind: "text",
    title: "contacts.json",
    meta: "312 rows · 4 columns",
    text: "[\n  {\n    \"name\":\"Priya Shah\",\n    \"team\":\"Finance\",\n    \"city\":\"Leeds\",\n    \"ext\":4102\n  },\n  {\n    \"name\":\"Tom Okafor\",\n    \"team\":\"Design\",\n    \"city\":\"Bristol\",\n    \"ext\":4117\n  }\n]",
    note: "Converted on this Mac. Excel output shows the table it holds as a preview.",
    copy: true, download: true, reveal: false
  },
  errors: ["That file is larger than 64 MiB.", "✕ Check the input and the From menu"]
});

// ---------------------------------------------------------------- JSON & YAML Formatter
SPEC({
  id: "devtools_format",
  src: "index.html:2668-2680, assets/officekit-slice-developer.js:996-1290,1800-1900",
  lede: "Format, minify and validate JSON or YAML as you type; key order and numbers stay exactly as you wrote them.",
  layout: "form",
  tabs: ["JSON & YAML", "Base64", "URL", "JWT", "Hash", "Timestamp", "Text", "Lines", "Find", "Markdown", "UUID"],
  input: {
    kind: "text",
    accept: [".json", ".yaml", ".yml"],
    placeholder: "Paste JSON or YAML",
    hint: "Open file… (⌘O) · up to 1 MiB · JSON or YAML is detected for you"
  },
  fields: [
    { id: "view", label: "Output", type: "seg", options: ["Pretty", "Minify", "To YAML"], default: "Pretty" },
    { id: "indent", label: "Indent", type: "select", options: ["2 spaces", "4 spaces", "Tabs"], default: "2 spaces", showIf: { field: "view", is: "Pretty" } }
  ],
  action: null,
  live: true,
  compute: (values, text) => {
    const src = String(text ?? '');
    if (!src.trim()) return null;
    let ok = true;
    try { JSON.parse(src); } catch (_) { ok = false; }
    if (!ok && !/^[{[]/.test(src.trimStart())) return null; // YAML: runs in the app
    if (!ok) {
      const kinds = [[/,(\s*)[}\]]/, 'trailing comma', "JSON doesn't allow a comma before a closing brace or bracket.", 'Remove it'],
        [/'[^'\n]*'/, 'single quotes', 'JSON strings and keys need double quotes.', 'Use double quotes'],
        [/[{,]\s*([A-Za-z_$][\w$-]*)\s*:/, 'unquoted key', 'JSON keys must be in double quotes.', 'Quote the keys'],
        [/\/\/|\/\*/, 'comment', "JSON doesn't allow comments. Remove the // or /* */ text.", null]];
      const hit = kinds.map(k => [k, k[0].exec(src)]).find(([, m]) => m);
      if (!hit) return { kind: 'text', title: '✕ Not valid JSON', text: 'Something is not closed. Check for a missing }, ] or ".' };
      const [[, title, explain, fix], m] = hit;
      const before = src.slice(0, m.index + (title === 'unquoted key' ? m[0].indexOf(m[1]) : 0));
      const line = before.split('\n').length, column = before.length - before.lastIndexOf('\n');
      return { kind: 'text', title: '✕ Not valid JSON', text: `Line ${line}, column ${column}: ${title}\n${explain}`, note: fix ? `One-click fix: ${fix}` : undefined };
    }
    if (values.view === 'To YAML') return null; // YAML output comes from the app's engine
    const minify = values.view === 'Minify';
    const unit = values.indent === 'Tabs' ? '\t' : values.indent === '4 spaces' ? '    ' : '  ';
    const toks = src.match(/"(?:[^"\\]|\\.)*"|[{}[\],:]|[^\s{}[\],:"]+/g) || [];
    const nl = n => (minify ? '' : '\n' + unit.repeat(n));
    let out = '', depth = 0;
    for (let i = 0; i < toks.length; i += 1) {
      const t = toks[i];
      if (t === '{' || t === '[') { const close = t === '{' ? '}' : ']'; if (toks[i + 1] === close) { out += t + close; i += 1; } else { depth += 1; out += t + nl(depth); } }
      else if (t === '}' || t === ']') { depth -= 1; out += nl(depth) + t; }
      else if (t === ',') out += ',' + nl(depth);
      else if (t === ':') out += minify ? ':' : ': ';
      else out += t;
    }
    const bytes = new TextEncoder().encode(src).length;
    return { kind: 'text', title: '✓ Valid JSON', meta: `JSON detected · ${bytes < 10240 ? bytes.toLocaleString() + ' B' : (bytes / 1024).toFixed(1) + ' KB'}`, text: out, copy: true, download: true };
  },
  result: {
    kind: "text",
    title: "✓ Valid JSON",
    meta: "JSON detected · 96 B",
    text: "{\n  \"id\": 1042,\n  \"name\": \"Quarterly report\",\n  \"tags\": [\n    \"finance\",\n    \"q3\"\n  ],\n  \"total\": 1250.50,\n  \"draft\": false\n}",
    note: "Formats on this Mac as you type. Nothing is saved or sent anywhere.",
    copy: true, download: true, reveal: false
  },
  errors: ["Line 4, column 14: trailing comma — JSON doesn't allow a comma before a closing brace.", "Not valid JSON or YAML. Check the indentation and punctuation."]
});

// ---------------------------------------------------------------- URL Encoder & Decoder
SPEC({
  id: "url_codec",
  src: "index.html:2682-2693, assets/officekit-slice-developer.js:1339-1405",
  lede: "Type in either field and the other updates: encode or decode URL text, with a table of the URL's parts.",
  layout: "form",
  tabs: ["JSON & YAML", "Base64", "URL", "JWT", "Hash", "Timestamp", "Text", "Lines", "Find", "Markdown", "UUID"],
  input: {
    kind: "text",
    placeholder: "For example: name=Ada Lovelace&city=London, UK",
    hint: "Plain text ⇅ Encoded: edit either side · up to 1 MiB"
  },
  fields: [
    { id: "mode", label: "What you are encoding", type: "seg", options: ["Component", "Whole URL"], default: "Component", help: "Component escapes every reserved character; Whole URL keeps : / ? & =" }
  ],
  action: null,
  live: true,
  compute: (values, text) => {
    const src = String(text ?? '');
    if (!src) return null;
    const whole = values.mode === 'Whole URL';
    let encoded;
    try { encoded = whole ? encodeURI(src) : encodeURIComponent(src).replace(/[!'()*]/g, c => `%${c.charCodeAt(0).toString(16).toUpperCase()}`); }
    catch (_) { return { kind: 'text', title: 'Not encoded', text: 'Text must contain valid Unicode.' }; }
    const items = [['Encoded', encoded]];
    const trimmed = src.trim();
    let query = '';
    if (/^[a-z][a-z0-9+.-]*:\/\//i.test(trimmed)) {
      try {
        const u = new URL(trimmed);
        const dec = s => { try { return decodeURIComponent(s); } catch (_) { return s; } };
        items.push(['Scheme', u.protocol.replace(/:$/, '')], ['Host', u.host]);
        if (u.pathname && u.pathname !== '/') items.push(['Path', dec(u.pathname)]);
        if (u.hash) items.push(['Fragment', dec(u.hash.slice(1))]);
        query = u.search;
      } catch (_) { /* no parts */ }
    } else if (/^\??[^=&\s]+=/.test(trimmed)) query = trimmed;
    let n = 0;
    for (const [k, v] of new URLSearchParams(query.replace(/^\?/, ''))) { if (n++ >= 100) break; items.push([k, v]); }
    return { kind: 'kv', items, note: items.length > 1 ? 'Parts: query parameters are decoded' : undefined, copy: true };
  },
  result: {
    kind: "kv",
    items: [["Encoded", "name%3DAda%20Lovelace%26city%3DLondon%2C%20UK"], ["name", "Ada Lovelace"], ["city", "London, UK"]],
    note: "Copies the side you didn't type in.",
    copy: true, download: false, reveal: false
  },
  errors: ["\"%2G\" at character 9 is not a valid escape. A % must be followed by two hex digits.", "These escapes don't spell valid UTF-8 text. Check the %XX bytes."]
});

// ---------------------------------------------------------------- Offline JWT Inspector
SPEC({
  id: "jwt_inspector",
  src: "index.html:2695-2706, assets/officekit-slice-developer.js:1380-1470",
  lede: "Decode a token on this Mac as you paste: its parts, when it expires and readable dates. Decoding does not prove a token is genuine.",
  layout: "form",
  tabs: ["JSON & YAML", "Base64", "URL", "JWT", "Hash", "Timestamp", "Text", "Lines", "Find", "Markdown", "UUID"],
  input: {
    kind: "text",
    placeholder: "Paste a token: header.payload.signature",
    hint: "A leading \"Bearer \" is fine · the token is cleared when you leave this page"
  },
  fields: [
    { id: "key", label: "Check with a secret or public key…", type: "textarea", help: "Secret (HS256/384/512) or public key in PEM (RS, PS, ES). Used once on this Mac, never saved." }
  ],
  action: null,
  live: true,
  compute: (values, text) => {
    const raw = String(text ?? '').trim().replace(/^Bearer\s+/i, '');
    if (!raw) return null;
    const fail = msg => ({ kind: 'text', title: 'Not a token', text: msg });
    const parts = raw.split('.');
    if (parts.length !== 3) return fail(`A JWT has three parts separated by dots (header.payload.signature); this has ${parts.length}.`);
    const seg = (s, label) => {
      if (!s || s.length % 4 === 1 || /[^A-Za-z0-9_-]/.test(s)) throw new Error(`The ${label} is not valid Base64URL.`);
      const bin = atob(s.replace(/-/g, '+').replace(/_/g, '/') + '='.repeat((4 - (s.length % 4)) % 4));
      let txt; try { txt = new TextDecoder('utf-8', { fatal: true }).decode(Uint8Array.from(bin, c => c.charCodeAt(0))); } catch (_) { throw new Error(`The ${label} is not UTF-8 text.`); }
      let v; try { v = JSON.parse(txt); } catch (_) { throw new Error(`The ${label} is not JSON.`); }
      if (!v || typeof v !== 'object' || Array.isArray(v)) throw new Error(`The ${label} must be a JSON object.`);
      return v;
    };
    let header, payload;
    try { header = seg(parts[0], 'header'); payload = seg(parts[1], 'payload'); } catch (e) { return fail(e.message); }
    const now = Date.now() / 1000;
    const isTime = v => typeof v === 'number' && isFinite(v) && v >= 0 && v < 1e11;
    const when = s => { const d = new Date(s * 1000), n = new Date(), t = d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
      const dd = Math.round((new Date(d.getFullYear(), d.getMonth(), d.getDate()) - new Date(n.getFullYear(), n.getMonth(), n.getDate())) / 86400000);
      return dd === 0 ? `${t} today` : dd === 1 ? `${t} tomorrow` : dd === -1 ? `${t} yesterday` : d.toLocaleString([], { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' }); };
    const rel = s => { const t = Math.round(Math.abs(s)); if (t < 60) return `${t} s`; const m = Math.floor(t / 60); if (m < 60) return `${m} min`; const h = Math.floor(m / 60); if (h < 48) return `${h} h${m % 60 ? ` ${m % 60} min` : ''}`; return `${Math.floor(h / 24)} days${h % 24 ? ` ${h % 24} h` : ''}`; };
    let head;
    if (isTime(payload.nbf) && payload.nbf > now) head = [`Not valid yet · valid from ${when(payload.nbf)}`, `starts in ${rel(payload.nbf - now)}`];
    else if (!('exp' in payload)) head = ['No expiry date', "this token has no exp claim, so it doesn't expire on its own"];
    else if (!isTime(payload.exp)) head = ['Expiry date is not a valid time', 'exp must be seconds since 1970'];
    else if (payload.exp <= now) head = [`Expired ${when(payload.exp)}`, `${rel(now - payload.exp)} ago`];
    else head = [`Valid until ${when(payload.exp)}`, `expires in ${rel(payload.exp - now)}`];
    const items = [head];
    if (typeof header.alg === 'string') items.push(['Algorithm', header.alg]);
    for (const k of ['typ', 'kid']) if (k in header) items.push([`Header ${k}`, JSON.stringify(header[k])]);
    for (const [k, v] of Object.entries(payload)) items.push([k, JSON.stringify(v) + (['exp', 'nbf', 'iat', 'auth_time', 'updated_at'].includes(k) && isTime(v) ? ` · ${when(v)}` : '')]);
    return { kind: 'kv', items, note: 'Signature not checked.', copy: true };
  },
  result: {
    kind: "kv",
    items: [["Valid until 17:00 today", "expires in 6 h"], ["Algorithm", "HS256"], ["Header typ", "\"JWT\""], ["sub", "\"user-2841\""], ["name", "\"Sam Rivera\""], ["iat", "1797598800 · 13:00 today"], ["exp", "1797613200 · 17:00 today"]],
    note: "Signature not checked. Check with a secret or public key to prove the token is genuine.",
    copy: true, download: false, reveal: false
  },
  errors: ["A JWT has three parts separated by dots (header.payload.signature); this has 2.", "Signature doesn't match this key."]
});

// ---------------------------------------------------------------- Network: DNS
SPEC({
  id: "network_dns",
  src: "index.html:1703-1724, assets/officekit-slice-developer.js:1558-1620,2356-2500",
  lede: "Check a host's DNS records with plain-language explanations; a ping runs alongside. Only the host you type leaves this Mac.",
  layout: "form",
  tabs: ["Check a host", "This Mac"],
  input: {
    kind: "text",
    placeholder: "Host name or IP address, then press Enter",
    hint: "Runs when you press Enter · Recent hosts appear under the field"
  },
  enter: true,
  fields: [
    { id: "type", label: "Record types", type: "select", options: ["All record types", "A · IPv4 address", "AAAA · IPv6 address", "CNAME · alias", "NS · name servers", "MX · mail server", "TXT · text record", "SPF · who may send email", "DKIM · email signing key"], default: "All record types" },
    { id: "selector", label: "DKIM selector", type: "text", placeholder: "For example google or selector1", help: "Your mail provider names it: the part before ._domainkey.", showIf: { field: "type", is: "DKIM · email signing key" } },
    { id: "resolver", label: "Resolver", type: "select", options: ["System resolver", "Cloudflare · 1.1.1.1", "Google · 8.8.8.8", "OpenDNS · 208.67.222.222", "Other · enter an IP below"], default: "System resolver" },
    { id: "server", label: "DNS server IP", type: "text", placeholder: "Use system resolver" },
    { id: "count", label: "Ping count · 1–10", type: "number", default: 4, min: 1, max: 10, step: 1 },
    { id: "timeout", label: "Timeout · seconds", type: "number", default: 3, min: 0.2, max: 5, step: 0.1, unit: "s" }
  ],
  action: null,
  live: false,
  compute: null,
  result: {
    kind: "report",
    sections: [
      { h: "DNS · system resolver · 38 ms", items: [["A", "93.184.215.14"], ["AAAA", "2606:2800:21f:cb07:6820:80da:af6b:8b2c"], ["CNAME", "—"], ["NS", "a.iana-servers.net"], ["NS", "b.iana-servers.net"], ["MX", "0 ."], ["TXT", "v=spf1 -all"]] },
      { h: "Reachable · 4 of 4 replies · 0% loss", items: [["Min", "11.2 ms"], ["Average", "12.6 ms"], ["Max", "14.9 ms"], ["Jitter", "1.38 ms"]] }
    ],
    note: "What these records mean: open the explanations under the DNS table.",
    copy: true, download: false, reveal: false
  },
  errors: ["example.invalid doesn't exist. Check the spelling.", "Enter the DKIM selector in Options."]
});

// ---------------------------------------------------------------- Network: Ping
SPEC({
  id: "network_ping",
  src: "index.html:1703-1724, assets/officekit-slice-developer.js:1584-1600,2370-2395,2460-2500",
  lede: "Check whether a host is reachable, with packet loss, latency and jitter, alongside its DNS records.",
  layout: "form",
  tabs: ["Check a host", "This Mac"],
  input: {
    kind: "text",
    placeholder: "Host name or IP address, then press Enter",
    hint: "Runs when you press Enter · DNS and a ping run together · ping works on macOS"
  },
  enter: true,
  fields: [
    { id: "count", label: "Ping count · 1–10", type: "number", default: 4, min: 1, max: 10, step: 1 },
    { id: "timeout", label: "Timeout · seconds", type: "number", default: 3, min: 0.2, max: 5, step: 0.1, unit: "s" },
    { id: "type", label: "Record types", type: "select", options: ["All record types", "A · IPv4 address", "AAAA · IPv6 address", "CNAME · alias", "NS · name servers", "MX · mail server", "TXT · text record", "SPF · who may send email", "DKIM · email signing key"], default: "All record types" },
    { id: "resolver", label: "Resolver", type: "select", options: ["System resolver", "Cloudflare · 1.1.1.1", "Google · 8.8.8.8", "OpenDNS · 208.67.222.222", "Other · enter an IP below"], default: "System resolver" }
  ],
  action: null,
  live: false,
  compute: null,
  result: {
    kind: "report",
    sections: [
      { h: "Reachable, with packet loss · 3 of 4 replies · 25% loss", items: [["Min", "24.1 ms"], ["Average", "31.7 ms"], ["Max", "48.3 ms"], ["Jitter", "9.86 ms"]] },
      { h: "DNS · system resolver · 22 ms", items: [["A", "198.51.100.24"], ["AAAA", "—"], ["NS", "ns1.example-dns.net"]] }
    ],
    note: "Checked 14:32 · DNS and ping. Results stay out of History.",
    copy: true, download: false, reveal: false
  },
  errors: ["No replies — the host may be down, or it may block ping while still working.", "Ping count must be a whole number from 1 to 10."]
});

// ---------------------------------------------------------------- Network: This Mac
SPEC({
  id: "network_interfaces",
  src: "index.html:1719-1721, assets/officekit-slice-developer.js:1622-1660,2553-2600",
  lede: "This Mac's active connection, its addresses, router and DNS servers, read on open. Nothing is sent.",
  layout: "form",
  tabs: ["Check a host", "This Mac"],
  input: { kind: "none" },
  fields: [],
  action: null,
  live: true,
  compute: null,
  result: {
    kind: "kv",
    items: [["Online via Wi-Fi", "en0"], ["IPv4", "192.168.1.42"], ["Router", "192.168.1.1"], ["DNS servers", "192.168.1.1, 1.1.1.1"], ["IPv6", "2a02:c7c:5d2e:9a00:1c4f:8e2b:9d10:4a61"], ["Other interfaces", "· 5 (4 inactive) · Show"]],
    note: "Read from this Mac at 14:35 · nothing sent",
    copy: true, download: false, reveal: false
  },
  errors: ["No active connection · connect to Wi-Fi or Ethernet"]
});

// ---------------------------------------------------------------- Clipboard & Snippets Studio
SPEC({
  id: "clipboard_manager",
  src: "index.html:1889-2048, assets/officekit-clipboard.js:1-30, app.py:4286-4440",
  lede: "Everything you copied, and your snippets. Pinned clips are kept. Nothing leaves this Mac.",
  layout: "form",
  tabs: ["History", "Snippets", "Dictation"],
  input: { kind: "none" },
  fields: [],
  action: null,
  live: true,
  compute: null,
  result: { kind: "list", items: [{ t: "{\"order\": 1042, \"status\": \"paid\"}", s: "Code & JSON · 2 min ago" }, { t: "https://example.com/invoices/1042", s: "Links & URLs · 5 min ago" }, { t: "Thanks, I'll send the draft by Friday.", s: "Text · pinned" }] },
  errors: [],
  custom: "clipboard",
  customNotes: [
    "Header 'All clips and snippets' with ← Clipboard settings; a search field; Quick paste ⌥V opens a palette where 1–9 paste the first nine clips.",
    "Left rail: views History / Snippets / Dictation; boards All Clips (count), Pinned Items, Code & JSON, Links & URLs, Images; then Snippet Folders.",
    "Password-manager copies (1Password, Bitwarden, Keychain) are concealed and ignored, stated under the rail.",
    "Selecting a clip shows a preview with Copy, Paste and Delete, and a Transform menu: Trim, UPPER, lower, Title, Slugify, Strip HTML, Format JSON, Minify JSON, Extract URLs, Extract Emails.",
    "Clips containing {{placeholders}} show 'Dynamic Template Detected' with Expand & Paste → (Espanso-style prompts) and Save as Snippet.",
    "More menu: New snippet, Import Snippets (JSON), Export Snippets (JSON), Clear Unpinned History, Clear Everything.",
    "Footer note: Auto-saved to local database."
  ]
});

// ---------------------------------------------------------------- Global Launcher
SPEC({
  id: "global_launcher",
  src: "index.html:1250-1300,15467, src-tauri/src/global_desktop.rs:170-185",
  lede: "Find apps, OfficeKit tools and snippets from any app with one shortcut; choose what it lists and which quick results it computes.",
  layout: "form",
  tabs: null,
  input: { kind: "none" },
  fields: [
    { id: "enabled", label: "Launcher", type: "toggle", default: true, help: "Turn off to free its shortcut for other apps." },
    { id: "shortcut", label: "Shortcut", type: "select", options: ["⌃⌥Space", "⌘Space"], default: "⌃⌥Space", help: "⌘Space works once Spotlight's shortcut is off." },
    { id: "apps", label: "Show in results: Apps", type: "toggle", default: true },
    { id: "tools", label: "Show in results: Tools", type: "toggle", default: true },
    { id: "snippets", label: "Show in results: Snippets", type: "toggle", default: true },
    { id: "calc", label: "Calculator", type: "toggle", default: true, help: "Sums like 24*7+12 and 15% of 800." },
    { id: "uuid", label: "UUID generator", type: "toggle", default: true, help: "Type uuid or guid." },
    { id: "pw", label: "Password generator", type: "toggle", default: true, help: "Type pw or password. Add a length to override the default." },
    { id: "pwlen", label: "Default length", type: "number", default: 20, min: 8, max: 128, help: "Choose 8–128 characters. “pw 32” overrides this setting.", showIf: { field: "pw", is: true } },
    { id: "pwsym", label: "Allowed special characters", type: "text", help: "Use unique punctuation only. Leave empty for letters and numbers.", showIf: { field: "pw", is: true } }
  ],
  action: null,
  live: true,
  compute: null,
  result: { kind: "list", items: [{ t: "Filter keys: ⌃1 All · ⌃2 Apps · ⌃3 Tools · ⌃4 Snippets", s: "Change key · Reset" }] },
  errors: [],
  custom: "launcher",
  customNotes: [
    "This tool opens Settings › Launcher (a settings card, not a tool page); the launcher itself is a floating panel summoned with ⌃⌥Space from any app.",
    "Card rows: Launcher on/off toggle; Shortcut (⌃⌥Space, or ⌘Space once Spotlight's is off); Show in results checkboxes Apps, Tools, Snippets (all on by default).",
    "Quick results toggles: Calculator (24*7+12, 15% of 800), UUID generator (type uuid or guid), Password generator (type pw or password; Default length 20, 8–128; Allowed special characters).",
    "Filter keys ⌃1–⌃4 jump to All / Apps / Tools / Snippets while the launcher is open; a 'Filter to change' menu with Change key and Reset links.",
    "In the browser build the card says 'Available in the OfficeKit desktop app.'"
  ]
});

// ---------------------------------------------------------------- Developer utilities (Base64 / Hash operation page)
SPEC({
  id: "developer_utilities",
  src: "index.html:2722-2748,12260-12290, assets/officekit-dev-views.js:19-31, officekit/engines/engine_devtools.py:145-310,476-512",
  lede: "JSON, Base64, URL, JWT, hash, time, text and UUID tools that answer on this Mac; nothing is saved or sent.",
  layout: "form",
  tabs: ["JSON & YAML", "Base64", "URL", "JWT", "Hash", "Timestamp", "Text", "Lines", "Find", "Markdown", "UUID"],
  input: { kind: "text", placeholder: "Paste text or structured data", hint: "Maximum input: 1 MiB UTF-8. Content is not saved or sent to a remote service." },
  fields: [
    { id: "op", label: "Tool and operation", type: "select", options: ["Format JSON", "JSON to YAML", "YAML to JSON", "Encode Base64", "Decode Base64", "Inspect JWT (unverified)", "Calculate hashes"], default: "Encode Base64" },
    { id: "hmac", label: "HMAC key (optional)", type: "password", placeholder: "Used transiently; never saved", showIf: { field: "op", is: "Calculate hashes" } }
  ],
  action: "Calculate hashes",
  live: false,
  compute: (values, text) => {
    const src = String(text ?? '');
    if (!src) return null;
    if (values.op === 'Encode Base64') {
      const bytes = new TextEncoder().encode(src); let bin = '';
      for (let i = 0; i < bytes.length; i += 1) bin += String.fromCharCode(bytes[i]);
      return { kind: 'text', title: 'Result', text: btoa(bin), copy: true, download: true };
    }
    if (values.op === 'Decode Base64') {
      const bad = { kind: 'text', title: 'Not decoded', text: 'Base64 input must be valid Base64 containing UTF-8 text' };
      if (!/^[A-Za-z0-9+/]*={0,2}$/.test(src) || src.length % 4) return bad;
      try { const bin = atob(src); return { kind: 'text', title: 'Result', text: new TextDecoder('utf-8', { fatal: true }).decode(Uint8Array.from(bin, c => c.charCodeAt(0))), copy: true, download: true }; }
      catch (_) { return bad; }
    }
    if (values.op === 'Format JSON') {
      let data; try { data = JSON.parse(src); } catch (_) { return { kind: 'text', title: 'Not formatted', text: 'This JSON is incomplete or invalid. Check its property names, commas and brackets.' }; }
      const sortKeys = v => (Array.isArray(v) ? v.map(sortKeys) : v && typeof v === 'object' ? Object.fromEntries(Object.keys(v).sort().map(k => [k, sortKeys(v[k])])) : v);
      const out = JSON.stringify(sortKeys(data), null, 2).replace(/[\u007f-￿]/g, c => '\\u' + c.charCodeAt(0).toString(16).padStart(4, '0'));
      return { kind: 'text', title: 'Result', text: out, copy: true, download: true };
    }
    return null; // YAML, JWT and hashes run in the app's engine
  },
  result: {
    kind: "kv",
    items: [["SHA-256", "2cf24dba5fb0a30e26e83b2ac5b9e29e1b161e5c1fa7425e73043362938b9824"], ["MD5", "5d41402abc4b2a76b9719d911017c592"], ["SHA-1", "aaf4c61ddcc5e8a2dabede0f3b482cd9aea9434d"], ["SHA-512", "9b71d224bd62f3785d96d46ad3ea3d73319bfbc2890caadae2dff72519673ca72323c3d99ba5c11d7c7acc6e14b8c5da0c4663475c2e5c3adef46f73bcdec043"], ["CRC32", "3610a686"]],
    note: "Hashes of “hello”. JWT inspection only decodes header and claims; it does not verify signatures. HMAC keys and pasted content are never saved.",
    copy: true, download: true, reveal: false
  },
  errors: ["Hash calculation failed. Check the text and HMAC key length.", "Base64 input must be valid Base64 containing UTF-8 text"]
});

// ---------------------------------------------------------------- Network diagnostics (whole page)
SPEC({
  id: "network_diagnostics",
  src: "index.html:1703-1724, assets/officekit-slice-developer.js:1558-1660,2300-2600",
  lede: "Check whether a host is reachable and what its DNS says, and see this Mac's connection.",
  layout: "form",
  tabs: ["Check a host", "This Mac"],
  input: { kind: "text", placeholder: "Host name or IP address, then press Enter" },
  enter: true,
  fields: [
    { id: "type", label: "Record types", type: "select", options: ["All record types", "A · IPv4 address", "AAAA · IPv6 address", "CNAME · alias", "NS · name servers", "MX · mail server", "TXT · text record", "SPF · who may send email", "DKIM · email signing key"], default: "All record types" },
    { id: "resolver", label: "Resolver", type: "select", options: ["System resolver", "Cloudflare · 1.1.1.1", "Google · 8.8.8.8", "OpenDNS · 208.67.222.222", "Other · enter an IP below"], default: "System resolver" },
    { id: "server", label: "DNS server IP", type: "text", placeholder: "Use system resolver" },
    { id: "count", label: "Ping count · 1–10", type: "number", default: 4, min: 1, max: 10, step: 1 },
    { id: "timeout", label: "Timeout · seconds", type: "number", default: 3, min: 0.2, max: 5, step: 0.1, unit: "s" }
  ],
  action: null,
  live: false,
  compute: null,
  result: {
    kind: "report",
    sections: [
      { h: "Reachable · 4 of 4 replies · 0% loss", items: [["Min", "11.2 ms"], ["Average", "12.6 ms"], ["Max", "14.9 ms"], ["Jitter", "1.38 ms"]] },
      { h: "DNS · system resolver · 38 ms", items: [["A", "93.184.215.14"], ["NS", "a.iana-servers.net"], ["MX", "0 ."], ["TXT", "v=spf1 -all"]] }
    ],
    copy: true, download: false, reveal: false
  },
  errors: ["Enter a host name such as example.com, or an IP address.", "The DNS lookup for example.com timed out. Check your connection, or choose another resolver in Options."],
  custom: "network",
  customNotes: [
    "Head row: 'Network diagnostics' with an ⓘ (DNS and ping send only the host you enter; This Mac is read locally; ping works on macOS) and a segmented Check a host / This Mac.",
    "Check a host: one field 'Host name or IP address, then press Enter' (a URL is trimmed to its host); no Run button. Under it: Recent hosts as links, and an Options popover (resolver, record types, count, timeout).",
    "Options: Record types (All, A, AAAA, CNAME, NS, MX, TXT, SPF, DKIM; DKIM asks for a selector), Resolver (System, Cloudflare 1.1.1.1, Google 8.8.8.8, OpenDNS 208.67.222.222, Other), DNS server IP, Ping count 1–10 (4), Timeout 0.2–5 s (3).",
    "Result cards: a Ping card (headline Reachable / Reachable, with packet loss / No replies / Ping timed out / macOS did not allow ping, 'N of N replies · N% loss', a min–max range bar with the average marked, Min/Average/Max/Jitter) and a DNS card (Type · Value table, Copy row actions, 'What these records mean' explanations).",
    "If DNS says the host doesn't exist or times out, a 'Can't reach <host> · ping skipped' card replaces the ping; an IP address skips DNS ('an IP address needs no lookup').",
    "This Mac: loads on open; 'Online via Wi-Fi · en0' card with IPv4, Router, DNS servers, IPv6 rows (Copy each) and a collapsible 'Other interfaces' table (name, Up/Inactive, addresses).",
    "One button in the bar: Copy report (host) / Copy all (This Mac). Status line: '✓ Checked 14:32 · DNS and ping' or 'Read from this Mac at 14:35 · nothing sent'. Results stay out of History."
  ]
});

// ---------------------------------------------------------------- JSON Compare (Compare › Text, both sides JSON)
SPEC({
  id: "json_compare",
  src: "assets/officekit-compare-text.js:1-195, assets/officekit-file-tools.js:513-520, officekit/engines/engine_developer.py:96-262",
  lede: "Paste two JSON texts: they are compared by structure, key order is ignored, and changes are listed by path.",
  layout: "form",
  tabs: ["Text", "Files & folders", "Images"],
  input: {
    kind: "two-texts",
    labels: ["Original", "Changed"],
    placeholders: ["Paste the original text", "Paste the changed text"],
    hint: "Each side up to 1 MiB · updates as you type"
  },
  fields: [
    { id: "copyAs", label: "Copy changes as", type: "select", options: ["Patch", "Markdown"], default: "Patch", help: "In the ⓘ note" }
  ],
  action: null,
  live: true,
  compute: (values, text) => {
    const [a, b] = Array.isArray(text) ? text : [text?.a ?? '', text?.b ?? ''];
    if (!a && !b) return null;
    const lcs = (x, y) => { const n = x.length, m = y.length, L = Array.from({ length: n + 1 }, () => new Array(m + 1).fill(0));
      for (let i = n - 1; i >= 0; i -= 1) for (let j = m - 1; j >= 0; j -= 1) L[i][j] = x[i] === y[j] ? L[i + 1][j + 1] + 1 : Math.max(L[i + 1][j], L[i][j + 1]);
      const ops = []; let i = 0, j = 0; while (i < n && j < m) { if (x[i] === y[j]) ops.push(['=', i++, j++]); else if (L[i + 1][j] >= L[i][j + 1]) ops.push(['-', i++]); else ops.push(['+', j++]); }
      while (i < n) ops.push(['-', i++]); while (j < m) ops.push(['+', j++]); return ops; };
    let A, B; try { A = JSON.parse(a); B = JSON.parse(b); } catch (_) {
      const split = s => { const l = s.split(/\r\n|\r|\n/); if (l[l.length - 1] === '') l.pop(); return l; };
      const x = split(a), y = split(b);
      return { kind: 'diff', meta: 'Compared line by line', lines: lcs(x, y).map(([k, i, j]) => [k, k === '+' ? y[i] : x[i]]) };
    }
    const kind = v => (v === null ? 'null' : Array.isArray(v) ? 'array' : typeof v);
    const canon = v => (kind(v) === 'object' ? '{' + Object.keys(v).sort().map(k => JSON.stringify(k) + ':' + canon(v[k])).join(',') + '}' : kind(v) === 'array' ? '[' + v.map(canon).join(',') + ']' : JSON.stringify(v));
    const prev = v => (kind(v) === 'object' ? (Object.keys(v).length ? '{' + Object.keys(v).sort().map(k => JSON.stringify(k) + ': ' + prev(v[k])).join(',') + '}' : '{}') : kind(v) === 'array' ? (v.length ? '[' + v.map(prev).join(',') + ']' : '[]') : JSON.stringify(v));
    const esc = k => String(k).replace(/~/g, '~0').replace(/\//g, '~1');
    const rows = [];
    const walk = (p, x, y) => {
      const where = p || '(root)';
      if (x === undefined) return void rows.push([where, `added ${prev(y)}`]);
      if (y === undefined) return void rows.push([where, 'removed']);
      if (kind(x) !== kind(y)) return void rows.push([where, `${prev(x)} → ${prev(y)}`]);
      if (kind(x) === 'object') { for (const k of [...new Set([...Object.keys(x), ...Object.keys(y)])].sort()) walk(`${p}/${esc(k)}`, Object.hasOwn(x, k) ? x[k] : undefined, Object.hasOwn(y, k) ? y[k] : undefined); return; }
      if (kind(x) === 'array') { let del = [], ins = [];
        const flush = () => { for (let t = 0; t < Math.max(del.length, ins.length); t += 1) { const i = del[t], j = ins[t]; if (j === undefined) walk(`${p}/${i}`, x[i], undefined); else if (i === undefined) walk(`${p}/${j}`, undefined, y[j]); else walk(`${p}/${i}`, x[i], y[j]); } del = []; ins = []; };
        for (const [op, i] of lcs(x.map(canon), y.map(canon))) { if (op === '=') flush(); else (op === '-' ? del : ins).push(i); } flush(); return; }
      if (canon(x) !== canon(y)) rows.push([where, `${prev(x)} → ${prev(y)}`]);
    };
    walk('', A, B);
    if (!rows.length) return { kind: 'text', text: 'No differences. The two JSON texts are equal; key order is ignored.' };
    return { kind: 'table', title: `${rows.length} ${rows.length === 1 ? 'change' : 'changes'}`, meta: 'Both are JSON · compared by structure, key order ignored', columns: ['Where', 'Change'], rows, note: 'Key order can differ without counting as a change.', copy: true };
  },
  result: {
    kind: "table",
    title: "3 changes",
    meta: "Both are JSON · compared by structure, key order ignored",
    columns: ["Where", "Change"],
    rows: [["/plan", "\"basic\" → \"team\""], ["/seats", "5 → 12"], ["/features/2", "added \"sso\""]],
    note: "Key order can differ without counting as a change.",
    copy: true, download: false, reveal: false
  },
  errors: ["Each side can be up to 1 MiB of text. Shorten it, or compare the files instead.", "JSON comparison input is invalid or exceeds supported limits."]
});

// ---------------------------------------------------------------- Text Diff (Compare › Text)
SPEC({
  id: "text_diff",
  src: "assets/officekit-compare-text.js:1-195, officekit/engines/engine_developer.py:438-490",
  lede: "Paste two texts to see what changed, line by line, side by side or as a patch.",
  layout: "form",
  tabs: ["Text", "Files & folders", "Images"],
  input: {
    kind: "two-texts",
    labels: ["Original", "Changed"],
    placeholders: ["Paste the original text", "Paste the changed text"],
    hint: "Each side up to 1 MiB · updates as you type · views: Changes, Side by side, As plain text"
  },
  fields: [
    { id: "copyAs", label: "Copy changes as", type: "select", options: ["Patch", "Markdown"], default: "Patch", help: "In the ⓘ note" }
  ],
  action: null,
  live: true,
  compute: (values, text) => {
    const [a, b] = Array.isArray(text) ? text : [text?.a ?? '', text?.b ?? ''];
    if (!a && !b) return null;
    if (!a || !b) return { kind: 'text', text: 'Paste the other text to compare' };
    const split = s => { const l = s.split(/\r\n|\r|\n/); if (l[l.length - 1] === '') l.pop(); return l; };
    const x = split(a), y = split(b), n = x.length, m = y.length;
    const L = Array.from({ length: n + 1 }, () => new Array(m + 1).fill(0));
    for (let i = n - 1; i >= 0; i -= 1) for (let j = m - 1; j >= 0; j -= 1) L[i][j] = x[i] === y[j] ? L[i + 1][j + 1] + 1 : Math.max(L[i + 1][j], L[i][j + 1]);
    const lines = []; let i = 0, j = 0, del = 0, ins = 0;
    const stats = { removed: 0, changed: 0, added: 0 };
    const gap = () => { const c = Math.min(del, ins); stats.changed += c; stats.removed += del - c; stats.added += ins - c; del = 0; ins = 0; };
    while (i < n || j < m) {
      if (i < n && j < m && x[i] === y[j]) { gap(); lines.push(['=', x[i]]); i += 1; j += 1; }
      else if (j >= m || (i < n && L[i + 1][j] >= L[i][j + 1])) { lines.push(['-', x[i]]); del += 1; i += 1; }
      else { lines.push(['+', y[j]]); ins += 1; j += 1; }
    }
    gap();
    if (!stats.removed && !stats.changed && !stats.added) return { kind: 'text', text: 'No differences. The two texts are the same.' };
    return { kind: 'diff', title: 'Compared line by line', meta: `${stats.removed} removed · ${stats.changed} changed · ${stats.added} added`, lines, copy: true };
  },
  result: {
    kind: "diff",
    title: "Compared line by line",
    meta: "0 removed · 1 changed · 1 added",
    lines: [["=", "Meeting moved to Thursday."], ["-", "Bring the Q3 figures."], ["+", "Bring the Q3 and Q4 figures."], ["=", "Room 4B, 10:00."], ["+", "Video link to follow."]],
    note: "When both sides are JSON, they are compared by structure instead.",
    copy: true, download: false, reveal: false
  },
  errors: ["Each side can be up to 1 MiB of text. Shorten it, or compare the files instead.", "Text comparison input is invalid, too different, or exceeds supported limits."]
});

// ---------------------------------------------------------------- Timestamp Converter
SPEC({
  id: "timestamp_converter",
  src: "assets/officekit-dev-views.js:66-115,236-330, officekit/engines/engine_developer.py:604-800",
  lede: "Any date or Unix time in, every format out, in your time, UTC and up to eight time zones.",
  layout: "form",
  tabs: ["JSON & YAML", "Base64", "URL", "JWT", "Hash", "Timestamp", "Text", "Lines", "Find", "Markdown", "UUID"],
  input: {
    kind: "text",
    placeholder: "Seconds, milliseconds, microseconds or a date",
    hint: "Opens on the current time · Now link refills it · seconds, ms or µs are read from the number of digits"
  },
  fields: [
    { id: "zones", label: "+ Add time zone", type: "text", placeholder: "For example Asia/Tokyo", help: "Up to 8, separated by commas. The zones you add are remembered on this Mac." }
  ],
  action: null,
  live: true,
  compute: (values, text) => {
    const raw = String(text ?? '').trim();
    if (!raw) return null;
    const bad = { kind: 'text', title: 'Not a time', text: 'This is not a time OfficeKit can read. Try seconds like 1733307200, or a date like 2026-12-04 15:00.' };
    let ms, unit, m;
    if (/^[+-]?\d+(\.\d+)?$/.test(raw)) {
      const digits = raw.replace(/^[+-]/, '').split('.')[0].length;
      unit = digits >= 15 ? 'microseconds' : digits >= 12 ? 'milliseconds' : 'seconds';
      ms = unit === 'seconds' ? Number(raw) * 1000 : unit === 'milliseconds' ? Number(raw) : Number(raw) / 1000;
    } else if ((m = /^(\d{4}-\d{2}-\d{2})[T ](\d{2}:\d{2})(:\d{2}(?:\.\d{1,6})?)?\s*(Z|[+-]\d{2}:?\d{2})$/i.exec(raw))) {
      ms = Date.parse(`${m[1]}T${m[2]}${m[3] || ':00'}${m[4].toUpperCase() === 'Z' ? 'Z' : m[4].replace(/^([+-]\d{2}):?(\d{2})$/, '$1:$2')}`); unit = 'date';
    } else if ((m = /^(\d{4})-(\d{2})-(\d{2})(?:[T ](\d{2}):(\d{2})(?::(\d{2})(?:\.\d+)?)?)?$/.exec(raw))) {
      ms = new Date(+m[1], +m[2] - 1, +m[3], +(m[4] || 0), +(m[5] || 0), +(m[6] || 0)).getTime(); unit = 'your time';
    } else return bad;
    const d = new Date(ms);
    if (!isFinite(ms) || d.getUTCFullYear() < 1 || d.getUTCFullYear() > 9999) return { kind: 'text', title: 'Not converted', text: 'Timestamp input is invalid, ambiguous or out of range.' };
    const frac = Math.round(((ms % 1000) + 1000) % 1000);
    const utc = d.toISOString().replace(/\.\d{3}Z$/, frac ? `.${String(frac).padStart(3, '0')}000Z` : 'Z');
    const row = zone => { const p = Object.fromEntries(new Intl.DateTimeFormat('en-GB', { timeZone: zone, weekday: 'short', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23', timeZoneName: 'short' }).formatToParts(d).map(x => [x.type, x.value]));
      return [p.timeZoneName, `${p.weekday} ${p.year}-${p.month}-${p.day} ${p.hour}:${p.minute}:${p.second} ${p.timeZoneName}`]; };
    const local = Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';
    const [abbr, mine] = row(local);
    const items = [[`Your time (${abbr})`, mine], ['UTC', utc]];
    const zones = String(values.zones || '').split(',').map(z => z.trim()).filter(Boolean);
    if (zones.length > 8) return { kind: 'text', title: 'Too many zones', text: 'Up to 8 time zones.' };
    for (const zone of zones) { try { items.push([zone.split('/').pop().replace(/_/g, ' '), row(zone)[1]]); } catch (_) { return { kind: 'text', title: 'Unknown zone', text: `"${zone}" is not a time zone name. Try a city such as Asia/Tokyo.` }; } }
    items.push(['Milliseconds', String(Math.floor(ms)) + (ms % 1 ? String(ms % 1).slice(1, 5).replace(/0+$/, '') : '')]);
    const secs = Math.round((ms - Date.now()) / 1000), abs = Math.abs(secs);
    let rel = 'now';
    if (abs >= 5) { const parts = []; let rest = abs; for (const [name, size] of [['year', 31536000], ['month', 2592000], ['day', 86400], ['hour', 3600], ['minute', 60], ['second', 1]]) { const n = Math.floor(rest / size); if (n >= 1) { parts.push(`${n} ${name}${n === 1 ? '' : 's'}`); rest -= n * size; } if (parts.length === 2) break; } rel = secs > 0 ? `in ${parts.join(' ')}` : `${parts.join(' ')} ago`; }
    items.push(['Relative', rel]);
    return { kind: 'kv', meta: `· ${unit}`, items, note: 'Converted on this Mac', copy: true };
  },
  result: {
    kind: "kv",
    meta: "· seconds",
    items: [["Your time (GMT)", "Fri 2026-12-04 10:13:20 GMT"], ["UTC", "2026-12-04T10:13:20Z"], ["Tokyo", "Fri 2026-12-04 19:13:20 GMT+9"], ["Milliseconds", "1796379200000"], ["Relative", "14 days ago"]],
    note: "Each row has a Copy action; added zones have Remove. The bar button is Copy UTC.",
    copy: true, download: false, reveal: false
  },
  errors: ["This is not a time OfficeKit can read. Try seconds like 1733307200, or a date like 2026-12-04 15:00.", "\"Mars/Base\" is not a time zone name. Try a city such as Asia/Tokyo."]
});

// ---------------------------------------------------------------- UUID Generator
SPEC({
  id: "uuid_generator",
  src: "assets/officekit-dev-views.js:13-15,666-716, assets/officekit-slice-developer.js:268-335, officekit/engines/engine_developer.py:826-935",
  lede: "UUIDs made on this Mac: random v4, time-ordered v7, or v5 from a name, up to 1,000 at a time.",
  layout: "form",
  tabs: ["JSON & YAML", "Base64", "URL", "JWT", "Hash", "Timestamp", "Text", "Lines", "Find", "Markdown", "UUID"],
  input: { kind: "none", hint: "New ones each time you open this view or press ⌘R. Up to 1,000. Made on this Mac and never saved." },
  fields: [
    { id: "version", label: "UUID version", type: "seg", options: ["v4 random", "v7 time-ordered", "v5 from a name"], default: "v4 random" },
    { id: "count", label: "How many", type: "select", options: ["1", "5", "10", "20", "100", "1,000"], default: "5", showIf: { field: "version", is: ["v4 random", "v7 time-ordered"] } },
    { id: "letters", label: "Letter case", type: "select", options: ["lowercase", "UPPERCASE"], default: "lowercase" },
    { id: "namespace", label: "Namespace", type: "select", options: ["DNS name", "URL", "OID", "X.500 name"], default: "DNS name", showIf: { field: "version", is: "v5 from a name" } },
    { id: "name", label: "Name", type: "text", placeholder: "Name, for example example.com", showIf: { field: "version", is: "v5 from a name" } }
  ],
  action: null,
  live: true,
  compute: (values) => {
    const rnd = n => { const b = new Uint8Array(n); if (globalThis.crypto?.getRandomValues) crypto.getRandomValues(b); else for (let i = 0; i < n; i += 1) b[i] = Math.floor(Math.random() * 256); return b; };
    const fmt = b => { const h = Array.from(b, x => x.toString(16).padStart(2, '0')).join(''); const s = `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20, 32)}`; return values.letters === 'UPPERCASE' ? s.toUpperCase() : s; };
    const out = [];
    if (values.version === 'v5 from a name') {
      const name = String(values.name ?? '');
      if (!name) return { kind: 'text', title: 'No name', text: 'Type a name to make a v5 UUID.' };
      const ns = { 'DNS name': '6ba7b810', URL: '6ba7b811', OID: '6ba7b812', 'X.500 name': '6ba7b814' }[values.namespace || 'DNS name'] + '9dad11d180b400c04fd430c8';
      const msg = new Uint8Array([...ns.match(/../g).map(x => parseInt(x, 16)), ...new TextEncoder().encode(name)]);
      const len = (((msg.length + 9 + 63) >> 6) << 6), buf = new Uint8Array(len); buf.set(msg); buf[msg.length] = 0x80;
      const dv = new DataView(buf.buffer); dv.setUint32(len - 4, (msg.length * 8) >>> 0); dv.setUint32(len - 8, Math.floor((msg.length * 8) / 2 ** 32));
      let h = [0x67452301, 0xEFCDAB89, 0x98BADCFE, 0x10325476, 0xC3D2E1F0]; const w = new Uint32Array(80);
      for (let o = 0; o < len; o += 64) {
        for (let i = 0; i < 16; i += 1) w[i] = dv.getUint32(o + i * 4);
        for (let i = 16; i < 80; i += 1) { const x = w[i - 3] ^ w[i - 8] ^ w[i - 14] ^ w[i - 16]; w[i] = (x << 1) | (x >>> 31); }
        let [a, b, c, d, e] = h;
        for (let i = 0; i < 80; i += 1) { const f = i < 20 ? (b & c) | (~b & d) : i < 40 ? b ^ c ^ d : i < 60 ? (b & c) | (b & d) | (c & d) : b ^ c ^ d; const k = i < 20 ? 0x5A827999 : i < 40 ? 0x6ED9EBA1 : i < 60 ? 0x8F1BBCDC : 0xCA62C1D6; const t = (((a << 5) | (a >>> 27)) + f + e + k + w[i]) >>> 0; e = d; d = c; c = ((b << 30) | (b >>> 2)) >>> 0; b = a; a = t; }
        h = [h[0] + a, h[1] + b, h[2] + c, h[3] + d, h[4] + e].map(v => v >>> 0);
      }
      const bytes = new Uint8Array(16); const hd = new DataView(bytes.buffer); for (let i = 0; i < 4; i += 1) hd.setUint32(i * 4, h[i]);
      bytes[6] = (bytes[6] & 0x0f) | 0x50; bytes[8] = (bytes[8] & 0x3f) | 0x80; out.push(fmt(bytes));
    } else {
      const count = Number(String(values.count ?? '5').replace(/,/g, '')) || 5;
      const v7 = values.version === 'v7 time-ordered', now = Date.now();
      for (let n = 0; n < count; n += 1) {
        const b = rnd(16);
        if (v7) { let t = now; for (let i = 5; i >= 0; i -= 1) { b[i] = t % 256; t = Math.floor(t / 256); } }
        b[6] = (b[6] & 0x0f) | (v7 ? 0x70 : 0x40); b[8] = (b[8] & 0x3f) | 0x80; out.push(fmt(b));
      }
      if (v7) out.sort();
    }
    return { kind: 'text', title: out.length === 1 ? 'Copy UUID' : `Copy ${out.length.toLocaleString('en-US')} UUIDs`, text: out.join('\n'), note: out.length > 20 ? 'More than 20: Download .txt · Download .csv' : 'Made on this Mac', copy: true, download: out.length > 20 };
  },
  result: {
    kind: "text",
    text: "3f9c2a71-8d4e-4b0a-9e51-6c2d7f80a1b3\n0b7e4d19-52fa-4c86-a3d1-9f6e2b05c784\nd28a6f03-1c97-4e5b-8f20-74b9c1e6a5d2\n6e15b8c4-a03d-4f72-b9e6-2d84f1c07a59\n9a4f7e20-36bd-4c18-8a5f-e1072d93b6c4",
    note: "Copy 5 UUIDs. More than 20: Download .txt · Download .csv (text links).",
    copy: true, download: false, reveal: false
  },
  errors: ["Type a name to make a v5 UUID.", "UUID request is invalid or exceeds the batch limit."]
});

// ---------------------------------------------------------------- Text Metrics (Text view)
SPEC({
  id: "text_metrics",
  src: "assets/officekit-dev-views.js:121-124,329-420, officekit/engines/engine_developer.py:503-527",
  lede: "Counts and every case style update as you type, on this Mac. Text is never saved.",
  layout: "form",
  tabs: ["JSON & YAML", "Base64", "URL", "JWT", "Hash", "Timestamp", "Text", "Lines", "Find", "Markdown", "UUID"],
  input: { kind: "text", placeholder: "Type or paste text", hint: "Empty: Insert placeholder text (1, 3, 5 or 10 paragraphs)" },
  fields: [
    { id: "locale", label: "Language for casing", type: "select", options: ["Standard", "Turkish", "Azeri"], default: "Standard", help: "In the ⓘ note. Turkish and Azeri change how i and I are cased." }
  ],
  action: null,
  live: true,
  compute: (values, text) => {
    const s = String(text ?? '');
    if (!s) return null;
    const graphemes = typeof Intl !== 'undefined' && Intl.Segmenter ? [...new Intl.Segmenter().segment(s)].length : Array.from(s).length;
    const segs = s.split(/\r\n|\r|\n/); if (segs[segs.length - 1] === '') segs.pop();
    const fmt = n => n.toLocaleString('en-US');
    const counts = [['Characters', graphemes], ['Words', s.split(/\s+/).filter(t => /[\p{L}\p{N}]/u.test(t)).length], ['Lines', segs.length], ['UTF-8 bytes', new TextEncoder().encode(s).length], ['Code points', Array.from(s).length], ['Blank lines', segs.filter(x => !x.trim()).length]].map(([k, v]) => [k, fmt(v)]);
    const tr = values.locale === 'Turkish' || values.locale === 'Azeri';
    const lower = t => (tr ? t.replace(/I/g, 'ı').replace(/İ/g, 'i') : t).toLowerCase();
    const upper = t => (tr ? t.replace(/i/g, 'İ') : t).toUpperCase();
    const head = c => (tr && c === 'i' ? 'İ' : c.toUpperCase());
    const tw = w => { const cs = Array.from(w); return head(cs[0] || '') + lower(cs.slice(1).join('')); };
    const ids = s.replace(/['’]/g, '').match(/[\p{L}\p{N}]+/gu) || [];
    const low = lower(s), at = low.search(/\p{L}/u);
    const cases = [['lowercase', low], ['UPPERCASE', upper(s)], ['Title Case', s.replace(/[\p{L}\p{N}]+(?:['’][\p{L}\p{N}]+)*/gu, tw)],
      ['Sentence case', at < 0 ? low : low.slice(0, at) + head(low[at]) + low.slice(at + 1)],
      ['camelCase', ids.length ? lower(ids[0]) + ids.slice(1).map(tw).join('') : ''], ['PascalCase', ids.map(tw).join('')],
      ['snake_case', ids.map(lower).join('_')], ['kebab-case', ids.map(lower).join('-')], ['CONSTANT_CASE', ids.map(upper).join('_')]];
    return { kind: 'report', sections: [{ h: 'Counts', items: counts }, { h: 'Case', items: cases }], note: 'Counted on this Mac', copy: true };
  },
  result: {
    kind: "report",
    sections: [
      { h: "Counts", items: [["Characters", "212"], ["Words", "36"], ["Lines", "3"], ["UTF-8 bytes", "214"], ["Code points", "212"], ["Blank lines", "1"]] },
      { h: "Case", items: [["lowercase", "quarterly report draft"], ["UPPERCASE", "QUARTERLY REPORT DRAFT"], ["Title Case", "Quarterly Report Draft"], ["snake_case", "quarterly_report_draft"]] },
      { h: "Transformations", items: [["Slug", "quarterly-report-draft"], ["Without HTML tags", "Quarterly report draft"], ["Straight quotes", "…"], ["Smart quotes", "…"], ["Single spaces", "…"]] }
    ],
    note: "Every case and transformation row has a Copy action. The bar button is Copy counts.",
    copy: true, download: false, reveal: false
  },
  errors: ["Text input is invalid or exceeds supported limits."]
});

// ---------------------------------------------------------------- Change Case (same Text view)
SPEC({
  id: "text_case",
  src: "assets/officekit-dev-views.js:16-17,329-420, officekit/engines/engine_developer.py:492-600",
  lede: "Every case style at once, with a language setting for Turkish and Azeri.",
  layout: "form",
  tabs: ["JSON & YAML", "Base64", "URL", "JWT", "Hash", "Timestamp", "Text", "Lines", "Find", "Markdown", "UUID"],
  input: { kind: "text", placeholder: "Type or paste text", hint: "Counts sit above the case rows on the same view" },
  fields: [
    { id: "locale", label: "Language for casing", type: "select", options: ["Standard", "Turkish", "Azeri"], default: "Standard", help: "Turkish and Azeri change how i and I are cased." }
  ],
  action: null,
  live: true,
  compute: (values, text) => {
    const s = String(text ?? '');
    if (!s) return null;
    const tr = values.locale === 'Turkish' || values.locale === 'Azeri';
    const lower = t => (tr ? t.replace(/I/g, 'ı').replace(/İ/g, 'i') : t).toLowerCase();
    const upper = t => (tr ? t.replace(/i/g, 'İ') : t).toUpperCase();
    const head = c => (tr && c === 'i' ? 'İ' : c.toUpperCase());
    const tw = w => { const cs = Array.from(w); return head(cs[0] || '') + lower(cs.slice(1).join('')); };
    const ids = s.replace(/['’]/g, '').match(/[\p{L}\p{N}]+/gu) || [];
    const low = lower(s), at = low.search(/\p{L}/u);
    const rows = [['lowercase', low], ['UPPERCASE', upper(s)], ['Title Case', s.replace(/[\p{L}\p{N}]+(?:['’][\p{L}\p{N}]+)*/gu, tw)],
      ['Sentence case', at < 0 ? low : low.slice(0, at) + head(low[at]) + low.slice(at + 1)],
      ['camelCase', ids.length ? lower(ids[0]) + ids.slice(1).map(tw).join('') : ''], ['PascalCase', ids.map(tw).join('')],
      ['snake_case', ids.map(lower).join('_')], ['kebab-case', ids.map(lower).join('-')], ['CONSTANT_CASE', ids.map(upper).join('_')]];
    return { kind: 'table', columns: ['Style', 'Result'], rows, note: 'Each row has its own Copy action.', copy: true };
  },
  result: {
    kind: "table",
    columns: ["Style", "Result"],
    rows: [["lowercase", "istanbul office hours"], ["UPPERCASE", "ISTANBUL OFFICE HOURS"], ["Title Case", "Istanbul Office Hours"], ["Sentence case", "Istanbul office hours"], ["camelCase", "istanbulOfficeHours"], ["PascalCase", "IstanbulOfficeHours"], ["snake_case", "istanbul_office_hours"], ["kebab-case", "istanbul-office-hours"]],
    note: "Each row has its own Copy action. The bar button is Copy counts.",
    copy: true, download: false, reveal: false
  },
  errors: ["Text input is invalid or exceeds supported limits."]
});

// ---------------------------------------------------------------- Clean & explore
SPEC({
  id: "data_clean_explore",
  src: "index.html:2708-2720, assets/officekit-data-workbench.js:1-60,600-760,1100-1120, officekit/engines/engine_data_tables.py:44-70",
  lede: "See every row, fix columns with steps you can undo, then export; the original file never changes.",
  layout: "form",
  tabs: ["Table", "Profile", "Rules", "Chart"],
  input: {
    kind: "files",
    accept: [".csv", ".tsv", ".tab", ".txt", ".xlsx", ".xls", ".json", ".yaml", ".yml"],
    multiple: false,
    zone: "Choose or drop a file to clean and explore it.",
    hint: "Kept in memory on this Mac while OfficeKit is open · up to 50 steps",
    sample: [{ name: "orders-2026.csv", meta: "1,240 rows · 7 columns · 96 KB" }]
  },
  fields: [
    { id: "filter", label: "Filter rows", type: "text", placeholder: "Filter: city = London and amount > 10", help: "Up to 10 conditions joined with and" },
    { id: "to", label: "To", type: "select", options: ["CSV", "TSV", "Excel", "JSON", "YAML", "HTML", "SQL"], default: "CSV", help: "Export format for Download" }
  ],
  action: null,
  live: true,
  compute: null,
  result: {
    kind: "table",
    title: "orders-2026.csv",
    meta: "1,240 rows · Steps: Trim spaces · all columns → Sort order_date A→Z",
    columns: ["order_id", "order_date", "customer", "city", "amount", "status"],
    rows: [["A-1001", "2026-01-03", "Harbour Tea Co", "Leeds", "182.40", "paid"], ["A-1002", "2026-01-03", "Nova Prints", "London", "96.00", "paid"], ["A-1003", "2026-01-04", "Greenfield Ltd", "", "412.75", "pending"], ["A-1004", "2026-01-05", "Nova Prints", "London", "96.00", "paid"], ["A-1005", "2026-01-06", "Kite & Co", "Bristol", "58.20", "refunded"]],
    note: "Each column's ▾ menu: Sort A→Z / Z→A, Trim spaces, Change case…, Fill blanks…, Find & replace…, Split…, Merge with…, Change type…, Rename…, Delete column. Chips highlight Duplicates and Blanks.",
    copy: true, download: true, reveal: false
  },
  errors: ["This file could not be opened as a table.", "A table can have up to 50 steps. Remove one to add another."]
});

// ---------------------------------------------------------------- Profile
SPEC({
  id: "data_profile",
  src: "assets/officekit-data-workbench.js:138-152,923-930,1108-1112,1157-1177",
  lede: "Type, blanks, distinct values, min, max and the most common value of every column.",
  layout: "form",
  tabs: ["Table", "Profile", "Rules", "Chart"],
  input: {
    kind: "files",
    accept: [".csv", ".tsv", ".tab", ".txt", ".xlsx", ".xls", ".json", ".yaml", ".yml"],
    multiple: false,
    zone: "Choose or drop a file to clean and explore it.",
    sample: [{ name: "orders-2026.csv", meta: "1,240 rows · 6 columns · 96 KB" }]
  },
  fields: [],
  action: null,
  live: true,
  compute: null,
  result: {
    kind: "table",
    title: "orders-2026.csv",
    meta: "1,240 rows",
    columns: ["Column", "Type", "Blank", "Distinct", "Min", "Max", "Notes"],
    rows: [["order_id", "text", "0", "1240", "", "", "every value is different"], ["order_date", "date", "0", "211", "2026-01-03", "2026-11-28", "most common: 2026-03-31 (19)"], ["customer", "text", "0", "318", "", "", "most common: Nova Prints (42)"], ["city", "text", "37", "24", "", "", "most common: London (402)"], ["amount", "number", "2", "876", "4.50", "2310.00", "average 187.42"], ["status", "text", "0", "3", "", "", "most common: paid (1102)"]],
    note: "Profile reflects the steps so far; the original file never changes.",
    copy: true, download: true, reveal: false
  },
  errors: ["This table has no rows."]
});

// ---------------------------------------------------------------- Duplicates
SPEC({
  id: "data_duplicates",
  src: "assets/officekit-data-workbench.js:15,50,693-733",
  lede: "Find rows that repeat on every column or on chosen columns, and remove them, keeping the first.",
  layout: "form",
  tabs: ["Table", "Profile", "Rules", "Chart"],
  input: {
    kind: "files",
    accept: [".csv", ".tsv", ".tab", ".txt", ".xlsx", ".xls", ".json", ".yaml", ".yml"],
    multiple: false,
    zone: "Choose or drop a file to clean and explore it.",
    sample: [{ name: "contacts-merged.csv", meta: "2,086 rows · 5 columns · 140 KB" }]
  },
  fields: [
    { id: "match", label: "Which columns must match", type: "seg", options: ["Every column matches", "Chosen columns match"], default: "Every column matches" },
    { id: "keys", label: "Columns", type: "text", placeholder: "email, phone", help: "Tick the columns that must match", showIf: { field: "match", is: "Chosen columns match" } }
  ],
  action: null,
  live: true,
  compute: null,
  result: {
    kind: "table",
    title: "Remove 14 duplicate rows",
    meta: "Duplicates highlighted · the first row of each group is kept",
    columns: ["#", "name", "email", "phone", "city"],
    rows: [["12", "Lena Park", "lena.park@example.com", "07700 900123", "York"], ["13", "Lena Park", "lena.park@example.com", "07700 900123", "York"], ["58", "Omar Reyes", "omar@example.org", "07700 900456", "Leeds"], ["59", "Omar Reyes", "omar@example.org", "07700 900456", "Leeds"]],
    note: "“Remove 14 duplicate rows” adds a step (Remove duplicates · email, phone) that you can undo.",
    copy: true, download: true, reveal: false
  },
  errors: ["This table is no longer open. Choose the file again."]
});

// ---------------------------------------------------------------- Validate (Rules)
SPEC({
  id: "data_validate",
  src: "assets/officekit-data-workbench.js:27-30,153-215,1108-1112, officekit/engines/engine_data_tables.py:48-56,857-960",
  lede: "Check every row against rules: required, unique, ranges, lists, email, URL, phone and patterns, with the failing rows.",
  layout: "form",
  tabs: ["Table", "Profile", "Rules", "Chart"],
  input: {
    kind: "files",
    accept: [".csv", ".tsv", ".tab", ".txt", ".xlsx", ".xls", ".json", ".yaml", ".yml"],
    multiple: false,
    zone: "Choose or drop a file to clean and explore it.",
    sample: [{ name: "signups-dec.csv", meta: "860 rows · 6 columns · 58 KB" }]
  },
  fields: [
    { id: "column", label: "Column", type: "select", options: ["email", "age", "country", "joined", "website", "phone"], default: "email" },
    { id: "rule", label: "Rule", type: "select", options: ["Required", "Unique", "Number range", "Date range", "Length", "One of a list", "Looks like an email", "Looks like a URL", "Looks like a phone number", "Matches a pattern"], default: "Looks like an email" },
    { id: "min", label: "Minimum", type: "number", showIf: { field: "rule", is: ["Number range", "Length"] } },
    { id: "max", label: "Maximum", type: "number", showIf: { field: "rule", is: ["Number range", "Length"] } },
    { id: "from", label: "From YYYY-MM-DD", type: "text", showIf: { field: "rule", is: "Date range" } },
    { id: "until", label: "To YYYY-MM-DD", type: "text", showIf: { field: "rule", is: "Date range" } },
    { id: "values", label: "Allowed values, comma-separated", type: "text", help: "List up to 200 allowed values, separated by commas.", showIf: { field: "rule", is: "One of a list" } },
    { id: "pattern", label: "Pattern", type: "text", showIf: { field: "rule", is: "Matches a pattern" } },
    { id: "save", label: "Save rules for next time", type: "toggle", default: false }
  ],
  action: "Add rule",
  live: false,
  compute: null,
  result: {
    kind: "table",
    title: "Rows failing any rule: 23",
    columns: ["Rule", "Failing rows"],
    rows: [["email: Looks like an email", "9"], ["email: Unique", "4"], ["age: Number range 16 to 120", "6"], ["country: One of a list", "5"], ["Failing row numbers", "14 27 88 102 131 190 …"]],
    note: "Show failing rows switches to Table with rule failures highlighted. Up to 50 rules at once.",
    copy: true, download: true, reveal: false
  },
  errors: ["The minimum is larger than the maximum.", "Up to 50 rules can be checked at once."]
});
