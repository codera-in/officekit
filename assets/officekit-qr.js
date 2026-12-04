/* QR code (UI item 21): one of the five Images tools. Kinds are Link, Wi-Fi, Text, Contact and Email; the code updates as you
   type. Colour and an optional logo are applied on this page to the engine's black and white code. The content, the Wi-Fi
   password and the logo are never stored or sent anywhere but the local API. */
(function (global) {
  'use strict';

  const doc = global.document;
  const DEBOUNCE_MS = 150;
  const KINDS = Object.freeze([['link', 'Link'], ['wifi', 'Wi-Fi'], ['text', 'Text'], ['contact', 'Contact'], ['email', 'Email']]);
  const SIZES = Object.freeze([['small', 'Small', 256], ['medium', 'Medium', 512], ['large', 'Large', 1024]]);
  const COLOURS = Object.freeze([['black', 'Black', '#000000'], ['navy', 'Navy', '#1e3a8a'], ['green', 'Green', '#166534'], ['maroon', 'Maroon', '#7f1d1d']]);
  const SECURITY = Object.freeze([['WPA', 'WPA2/WPA3'], ['WEP', 'WEP'], ['nopass', 'No password']]);
  const LOGO_BYTES = 1048576;
  const LOGO_SHARE = 0.22;
  const FIELDS = Object.freeze({
    link: [['url', 'Link', 'https://example.com', 'url']],
    wifi: [['ssid', 'Network name', 'Studio-5G', 'text'], ['password', 'Password', '', 'password']],
    text: [['text', 'Text', 'Type or paste text', 'area']],
    contact: [['name', 'Name', 'Ada Lovelace', 'text'], ['phone', 'Phone', '+44 20 7946 0000', 'tel'], ['email', 'Email', 'ada@example.com', 'email'], ['company', 'Company', '', 'text']],
    email: [['to', 'To', 'name@example.com', 'email'], ['subject', 'Subject', '', 'text'], ['body', 'Message', '', 'area']],
  });
  const state = { kind: 'link', values: {}, security: 'WPA', size: 'medium', colour: 'black', save: 'png', logo: null, logoUrl: '', png: null, token: 0, built: false, wifiName: '' };

  const slice = () => global.OfficeKitDeveloperSlice;
  const byId = id => doc.getElementById(id);
  const el = (tag, className, text) => { const node = doc.createElement(tag); if (className) node.className = className; if (text !== undefined && text !== null) node.textContent = text; return node; };
  const debounce = fn => { let timer = 0; return () => { global.clearTimeout(timer); timer = global.setTimeout(fn, DEBOUNCE_MS); }; };

  // ---------------------------------------------------------------- pure helpers
  const wifiEscape = value => String(value).replace(/([\\;,:"])/g, '\\$1');
  const vcardEscape = value => String(value).replace(/\\/g, '\\\\').replace(/\r?\n/g, '\\n').replace(/([;,])/g, '\\$1');
  // The text a phone reads from the code, or '' while the required fields are empty.
  function payload(kind, v = {}, security = 'WPA') {
    const get = key => String(v[key] ?? '').trim();
    if (kind === 'link') return get('url');
    if (kind === 'text') return String(v.text ?? '').replace(/\s+$/, '');
    if (kind === 'wifi') {
      if (!get('ssid')) return '';
      const type = ['WPA', 'WEP', 'nopass'].includes(security) ? security : 'WPA';
      if (type !== 'nopass' && !v.password) return '';
      return type === 'nopass' ? `WIFI:T:nopass;S:${wifiEscape(get('ssid'))};;` : `WIFI:T:${type};S:${wifiEscape(get('ssid'))};P:${wifiEscape(v.password)};;`;
    }
    if (kind === 'contact') {
      if (!get('name') && !get('phone') && !get('email')) return '';
      const name = get('name');
      const [last, ...first] = name.split(/\s+/).reverse();
      const lines = ['BEGIN:VCARD', 'VERSION:3.0', `N:${vcardEscape(last || '')};${vcardEscape(first.reverse().join(' '))};;;`, `FN:${vcardEscape(name)}`];
      if (get('company')) lines.push(`ORG:${vcardEscape(get('company'))}`);
      if (get('phone')) lines.push(`TEL;TYPE=CELL:${vcardEscape(get('phone'))}`);
      if (get('email')) lines.push(`EMAIL:${vcardEscape(get('email'))}`);
      lines.push('END:VCARD');
      return lines.join('\n');
    }
    if (kind === 'email') {
      if (!get('to')) return '';
      const query = [['subject', get('subject')], ['body', String(v.body ?? '').trim()]].filter(([, value]) => value).map(([key, value]) => `${key}=${encodeURIComponent(value)}`);
      return `mailto:${get('to')}${query.length ? `?${query.join('&')}` : ''}`;
    }
    return '';
  }
  const sizePx = key => (SIZES.find(([name]) => name === key) || SIZES[1])[2];
  const colourHex = key => (COLOURS.find(([name]) => name === key) || COLOURS[0])[2];
  // A logo covers the middle of the code, so it needs the highest error correction.
  const errorCorrection = hasLogo => (hasLogo ? 'H' : 'M');
  // Recolours the engine's SVG and adds the logo (a data URL) in the middle on a white square.
  function styleSvg(svg, hex, logoUrl) {
    if (typeof svg !== 'string' || !svg.includes('<svg')) throw new Error(slice().MESSAGES.invalidResponse);
    let out = svg.replace('fill="#000"', `fill="${hex}"`);
    const view = /viewBox="0 0 (\d+) (\d+)"/.exec(out);
    if (logoUrl && view) {
      const side = Number(view[1]); const box = side * LOGO_SHARE; const at = (side - box) / 2; const pad = box * 0.12;
      const image = `<rect x="${at - pad}" y="${at - pad}" width="${box + 2 * pad}" height="${box + 2 * pad}" fill="#fff"/><image href="${logoUrl}" x="${at}" y="${at}" width="${box}" height="${box}" preserveAspectRatio="xMidYMid meet"/>`;
      out = out.replace('</svg>', `${image}</svg>`);
    }
    return out;
  }

  // ---------------------------------------------------------------- page
  function field(kind, [key, label, placeholder, type]) {
    const wrap = el('div', 'ok-devlive-field'); const l = el('label', '', label); l.setAttribute('for', `qr-${key}`);
    const input = el(type === 'area' ? 'textarea' : 'input'); input.id = `qr-${key}`; input.placeholder = placeholder; input.autocomplete = 'off'; input.spellcheck = false;
    if (type !== 'area') input.type = type; else input.rows = 4;
    input.maxLength = 2953; input.value = state.values[key] ?? '';
    input.addEventListener('input', () => { state.values[key] = input.value; schedule(); });
    wrap.append(l, input);
    if (kind === 'wifi' && key === 'ssid' && state.wifiName) { wrap.append(useNetworkLink()); }
    return wrap;
  }
  function useNetworkLink() {
    const b = el('button', 'ok-text-link', "Use this Mac's network"); b.type = 'button'; b.id = 'qr-use-network';
    b.onclick = () => { state.values.ssid = state.wifiName; const input = byId('qr-ssid'); if (input) input.value = state.wifiName; schedule(); byId('qr-password')?.focus(); };
    return b;
  }
  function option(label, id, items, value, onchange) {
    const wrap = el('label', 'ok-devlive-hint', `${label} `);
    const select = el('select', 'ok-devlive-select'); select.id = id;
    for (const item of items) { const o = el('option', '', item[1]); o.value = item[0]; select.append(o); }
    select.value = value; select.onchange = () => onchange(select.value);
    wrap.append(select);
    return wrap;
  }
  function renderFields() {
    const host = byId('qr-fields'); host.replaceChildren();
    for (const spec of FIELDS[state.kind]) host.append(field(state.kind, spec));
    byId('qr-security-wrap').hidden = state.kind !== 'wifi';
    byId('qr-help').textContent = { link: 'Point a phone camera at it to open the link.', wifi: 'Point a phone camera at it to join. The password is not saved anywhere.', text: 'Point a phone camera at it to read the text.', contact: 'Point a phone camera at it to add the contact.', email: 'Point a phone camera at it to write the email.' }[state.kind];
  }
  function build(root) {
    root.replaceChildren();
    const section = el('section', 'ok-devlive ok-qr'); section.id = 'qr-panel'; section.setAttribute('aria-labelledby', 'qr-title');
    const head = el('div', 'ok-devlive-head'); const h1 = el('h1', '', 'QR code'); h1.id = 'qr-title';
    const about = el('details', 'ok-devlive-about'); const summary = el('summary', '', 'i'); summary.setAttribute('aria-label', 'About QR code');
    const pop = el('div', 'ok-devlive-pop'); pop.setAttribute('role', 'note'); pop.append(el('p', '', 'Made on this Mac as you type. What you enter, the Wi-Fi password and your logo are never saved or sent anywhere.'), el('p', '', 'A logo covers the middle of the code, so the code uses the strongest error correction when one is added.'));
    about.append(summary, pop); head.append(h1, about);
    const kinds = el('div', 'ok-segmented ok-devlive-seg'); kinds.id = 'qr-kinds'; kinds.setAttribute('role', 'group'); kinds.setAttribute('aria-label', 'What the code holds');
    for (const [key, label] of KINDS) {
      const b = el('button', 'ok-segment', label); b.type = 'button'; b.dataset.kind = key; b.setAttribute('aria-pressed', String(key === state.kind));
      b.onclick = () => { state.kind = key; for (const x of kinds.children) x.setAttribute('aria-pressed', String(x === b)); renderFields(); update(); };
      kinds.append(b);
    }
    const fields = el('div', 'ok-qr-fields'); fields.id = 'qr-fields';
    const logoLink = el('button', 'ok-text-link', 'Add a logo…'); logoLink.type = 'button'; logoLink.id = 'qr-logo';
    const logoInput = el('input'); logoInput.type = 'file'; logoInput.id = 'qr-logo-input'; logoInput.accept = 'image/png,image/jpeg,image/svg+xml,image/webp'; logoInput.hidden = true;
    logoLink.onclick = () => { if (state.logo) clearLogo(); else logoInput.click(); };
    logoInput.onchange = () => { const file = logoInput.files?.[0]; logoInput.value = ''; if (file) setLogo(file); };
    const options = el('div', 'ok-qr-options');
    const security = option('Security', 'qr-security', SECURITY, state.security, value => { state.security = value; update(); });
    security.id = 'qr-security-wrap';
    options.append(security, option('Size', 'qr-size', SIZES, state.size, value => { state.size = value; update(); }), option('Colour', 'qr-colour', COLOURS, state.colour, value => { state.colour = value; update(); }),
      option('Save as', 'qr-save-as', [['png', 'PNG'], ['svg', 'SVG']], state.save, value => { state.save = value; }), logoLink, logoInput);
    const help = el('p', 'ok-devlive-hint'); help.id = 'qr-help';
    const err = el('p', 'ok-devlive-bad ok-devlive-hint'); err.id = 'qr-error'; err.hidden = true; err.setAttribute('role', 'alert'); err.setAttribute('data-officekit-no-bug-report', 'true');
    const left = el('div', 'ok-devlive-body'); left.append(fields, options, help, err);
    const preview = el('div', 'ok-qr-preview'); preview.id = 'qr-preview';
    const img = el('img'); img.id = 'qr-image'; img.alt = 'QR code'; img.hidden = true;
    const empty = el('p', 'ok-devlive-empty', 'Fill in the fields to see the code.'); empty.id = 'qr-empty';
    preview.append(img, empty);
    const split = el('div', 'ok-qr-split'); split.append(left, preview);
    const saveButton = el('button', 'btn btn-primary', 'Save PNG or SVG…'); saveButton.type = 'button'; saveButton.id = 'qr-save'; saveButton.disabled = true; saveButton.onclick = save;
    const copyButton = el('button', 'btn btn-primary', 'Copy image'); copyButton.type = 'button'; copyButton.id = 'qr-copy'; copyButton.disabled = true; copyButton.onclick = copyImage;
    const dock = el('footer', 'ok-action-dock'); dock.setAttribute('aria-label', 'QR code actions');
    const status = el('p', 'ok-action-dock__status', 'Updates as you type'); status.id = 'qr-status'; status.setAttribute('role', 'status'); status.setAttribute('aria-live', 'polite');
    const controls = el('div', 'ok-action-dock__controls'); controls.append(saveButton, copyButton); dock.append(status, controls);
    section.append(head, kinds, split, dock);
    root.append(section);
    renderFields();
    state.built = true;
  }
  const setStatus = (text, bad = false) => { const node = byId('qr-status'); if (!node) return; node.textContent = text; if (bad) node.dataset.devliveTone = 'bad'; else delete node.dataset.devliveTone; };
  function showError(message) { const node = byId('qr-error'); node.hidden = !message; node.textContent = message || ''; }

  // The Wi-Fi name is offered only when macOS already lets this app read it; there is no permission prompt, and a missing
  // or refused read just leaves the link out.
  async function probeNetwork() {
    state.wifiName = '';
    const invoke = global.__TAURI__?.core?.invoke;
    if (typeof invoke !== 'function') return;
    try {
      const name = await invoke('current_wifi_name');
      if (typeof name === 'string' && name.trim() && name.length <= 32) state.wifiName = name.trim();
    } catch (_) { /* not allowed, not on Wi-Fi or not available */ }
    if (state.built && state.kind === 'wifi') renderFields();
  }

  function setLogo(file) {
    if (!/^image\/(png|jpeg|svg\+xml|webp)$/.test(file.type) || file.size > LOGO_BYTES) { setStatus('Choose a PNG, JPEG, SVG or WebP logo up to 1 MiB.', true); return; }
    const reader = new FileReader();
    reader.onload = () => { state.logo = file.name; state.logoUrl = String(reader.result); byId('qr-logo').textContent = 'Remove logo'; update(); };
    reader.onerror = () => setStatus('The logo could not be read.', true);
    reader.readAsDataURL(file);
  }
  function clearLogo() { state.logo = null; state.logoUrl = ''; byId('qr-logo').textContent = 'Add a logo…'; update(); }

  const schedule = debounce(() => update());
  const loadImage = src => new Promise((resolve, reject) => { const image = new global.Image(); image.onload = () => resolve(image); image.onerror = () => reject(new Error('The image could not be drawn.')); image.src = src; });

  // The engine returns black on white; modules darker than the middle grey take the chosen colour.
  async function paint(base64, hex, logoUrl) {
    const image = await loadImage(`data:image/png;base64,${base64}`);
    const canvas = doc.createElement('canvas'); canvas.width = image.width; canvas.height = image.height;
    const ctx = canvas.getContext('2d');
    ctx.drawImage(image, 0, 0);
    if (hex !== '#000000') {
      const data = ctx.getImageData(0, 0, canvas.width, canvas.height);
      const r = parseInt(hex.slice(1, 3), 16); const g = parseInt(hex.slice(3, 5), 16); const b = parseInt(hex.slice(5, 7), 16);
      for (let i = 0; i < data.data.length; i += 4) if (data.data[i] < 128) { data.data[i] = r; data.data[i + 1] = g; data.data[i + 2] = b; }
      ctx.putImageData(data, 0, 0);
    }
    if (logoUrl) {
      const logo = await loadImage(logoUrl);
      const box = Math.round(canvas.width * LOGO_SHARE); const at = Math.round((canvas.width - box) / 2); const pad = Math.round(box * 0.12);
      ctx.fillStyle = '#ffffff'; ctx.fillRect(at - pad, at - pad, box + 2 * pad, box + 2 * pad);
      const scale = Math.min(box / logo.width, box / logo.height);
      const w = logo.width * scale; const h = logo.height * scale;
      ctx.drawImage(logo, at + (box - w) / 2, at + (box - h) / 2, w, h);
    }
    return canvas;
  }
  const toBlob = canvas => new Promise((resolve, reject) => canvas.toBlob(blob => (blob ? resolve(blob) : reject(new Error('The image could not be made.'))), 'image/png'));

  async function update() {
    const token = ++state.token;
    const text = payload(state.kind, state.values, state.security);
    const img = byId('qr-image'); const empty = byId('qr-empty');
    state.png = null; byId('qr-save').disabled = true; byId('qr-copy').disabled = true;
    if (!text) { img.hidden = true; empty.hidden = false; showError(''); setStatus('Updates as you type'); return; }
    try {
      const request = slice().qrRequest({ payload: text, errorCorrection: errorCorrection(Boolean(state.logoUrl)), sizePx: sizePx(state.size), format: 'png' });
      const data = slice().parseQrResponse(await slice().postJson(request.path, request.body, slice().MESSAGES.qr));
      const canvas = await paint(data.data, colourHex(state.colour), state.logoUrl);
      if (token !== state.token) return;
      state.png = await toBlob(canvas);
      img.src = canvas.toDataURL('image/png'); img.hidden = false; empty.hidden = true;
      showError('');
      byId('qr-save').disabled = false; byId('qr-copy').disabled = false;
      setStatus('Updates as you type');
    } catch (error) {
      if (token !== state.token) return;
      img.hidden = true; empty.hidden = false;
      showError(error?.message || slice().MESSAGES.qr);
    }
  }

  async function copyImage() {
    if (!state.png) return;
    try {
      if (!global.navigator?.clipboard?.write || typeof global.ClipboardItem !== 'function') throw new Error('unavailable');
      await global.navigator.clipboard.write([new global.ClipboardItem({ 'image/png': state.png })]);
      setStatus('Image copied. Paste it into a document.');
    } catch (_) { setStatus('Could not copy the image. Use Save instead.', true); }
  }
  async function save() {
    const text = payload(state.kind, state.values, state.security);
    if (!text) return;
    try {
      let blob; let name;
      if (state.save === 'svg') {
        const request = slice().qrRequest({ payload: text, errorCorrection: errorCorrection(Boolean(state.logoUrl)), sizePx: sizePx(state.size), format: 'svg' });
        const data = slice().parseQrResponse(await slice().postJson(request.path, request.body, slice().MESSAGES.qr));
        blob = new Blob([styleSvg(data.data, colourHex(state.colour), state.logoUrl)], { type: 'image/svg+xml' }); name = 'qr-code.svg';
      } else { if (!state.png) return; blob = state.png; name = 'qr-code.png'; }
      await global.officekitDownloadResultBlob(blob, name);
      setStatus(`Saved ${name}.`);
    } catch (error) { setStatus(error?.message || 'The file could not be saved.', true); }
  }

  function open(root) {
    // Every visit starts blank: nothing typed, no password and no logo carries over.
    reset();
    build(root);
    probeNetwork();
    update();
    byId('qr-url')?.focus();
  }
  // Forget everything typed (including the Wi-Fi password and the logo) when another tool opens.
  function reset() { state.kind = 'link'; state.security = 'WPA'; state.values = {}; state.logo = null; state.logoUrl = ''; state.png = null; state.built = false; state.token += 1; }

  global.OfficeKitQr = Object.freeze({ open, reset, payload, styleSvg, errorCorrection, sizePx, colourHex, KINDS, SIZES, COLOURS, SECURITY, state });
})(window);
